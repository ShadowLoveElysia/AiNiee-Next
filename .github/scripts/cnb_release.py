"""Mirror published release metadata and build assets without pushing Git refs."""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
import hashlib
import json
import os
from pathlib import Path
import time
from urllib.parse import quote, urlparse

import requests

API = "https://api.cnb.cool"
RETRYABLE = {408, 429, 500, 502, 503, 504}


class MirrorError(RuntimeError):
    pass


def _request(session, method, url, *, token=None, payload=None, file=None, size=None, allow_404=False, attempts=3):
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.port not in (None, 443):
        raise MirrorError("Invalid upload or API address")
    if token and parsed.hostname != "api.cnb.cool":
        raise MirrorError("Upload confirmation must use the CNB API host")
    headers = {"Accept": "application/vnd.cnb.api+json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if file is not None:
        headers.update({"Content-Type": "application/octet-stream", "Content-Length": str(size)})
    for attempt in range(attempts):
        response = None
        try:
            if file is not None:
                file.seek(0)
            response = session.request(method, url, headers=headers, json=payload, data=file,
                                       timeout=(15, 300), allow_redirects=False)
            if 200 <= response.status_code < 300 or (allow_404 and response.status_code == 404):
                return response
            status = response.status_code
            response.close()
            if status not in RETRYABLE:
                raise MirrorError(f"CNB request failed (HTTP {status})")
        except requests.RequestException:
            if response is not None:
                response.close()
        if attempt + 1 < attempts:
            time.sleep(2 ** attempt)
    raise MirrorError("CNB request failed after limited retries")


def _api(session, method, path, token, *, payload=None, allow_404=False, attempts=3):
    response = _request(session, method, API + path, token=token, payload=payload,
                        allow_404=allow_404, attempts=attempts)
    try:
        if response.status_code == 404:
            return None
        if not response.content:
            return {}
        result = response.json()
        if not isinstance(result, dict):
            raise MirrorError("Invalid CNB API response")
        return result
    except ValueError:
        raise MirrorError("Invalid CNB API response") from None
    finally:
        response.close()


def _assets(metadata, directory):
    entries = metadata.get("assets")
    if not isinstance(entries, list) or not entries:
        raise MirrorError("Release has no build assets")
    selected = {}
    for entry in entries:
        if not isinstance(entry, dict):
            raise MirrorError("Invalid release asset metadata")
        name, size = entry.get("name"), entry.get("size")
        if (not isinstance(name, str) or not name or name in {".", ".."}
                or any(char in name for char in ("/", "\\", "\0")) or name in selected
                or type(size) is not int or size < 0):
            raise MirrorError("Invalid release asset name or size")
        path = directory / name
        if path.is_symlink() or not path.is_file() or path.stat().st_size != size:
            raise MirrorError("A build asset is missing or has the wrong size")
        selected[name] = (path, size)
    return selected


def _marker(metadata):
    identity = {key: metadata.get(key) for key in ("tag_name", "name", "body", "draft", "prerelease")}
    identity["assets"] = sorted(({key: asset.get(key) for key in ("id", "name", "size", "updated_at")}
                                 for asset in metadata["assets"]), key=lambda asset: asset["name"])
    digest = hashlib.sha256(json.dumps(identity, sort_keys=True, ensure_ascii=True).encode()).hexdigest()
    return f"<!-- ainiee-cnb-mirror:{digest} -->"


def _complete(release, assets):
    remote = {entry.get("name"): entry.get("size") for entry in (release.get("assets") or []) if isinstance(entry, dict)}
    return all(remote.get(name) == size for name, (_, size) in assets.items())


class _UploadStream:
    def __init__(self, stream, name, size):
        self.stream, self.name, self.size = stream, name, size
        self.last_report = time.monotonic()

    def seek(self, position):
        self.stream.seek(position)
        print(f"Sending {self.name} ({self.size} bytes)", flush=True)

    def read(self, length=-1):
        chunk = self.stream.read(length)
        now = time.monotonic()
        if now - self.last_report >= 30:
            print(f"{self.name}: {self.stream.tell()} / {self.size} bytes read", flush=True)
            self.last_report = now
        return chunk


def _upload_asset(release_path, token, name, path, size, session):
    with (requests.Session() if session is None else nullcontext(session)) as session:
        try:
            stage = "upload URL request"
            upload = _api(session, "POST", release_path + "/asset-upload-url", token,
                          payload={"asset_name": name, "size": size, "overwrite": True, "ttl": 0})
            upload_url, verify_url = upload.get("upload_url"), upload.get("verify_url")
            if not isinstance(upload_url, str) or not isinstance(verify_url, str):
                raise MirrorError("CNB upload addresses are missing")
            if urlparse(verify_url).hostname != "api.cnb.cool":
                raise MirrorError("Upload confirmation must use the CNB API host")
            stage = "asset transfer"
            with path.open("rb") as stream:
                _request(session, "PUT", upload_url, file=_UploadStream(stream, name, size), size=size).close()
            stage = "asset confirmation"
            _request(session, "POST", verify_url, token=token).close()
            print("CNB asset uploaded:", json.dumps(name, ensure_ascii=True), flush=True)
        except MirrorError as exc:
            raise MirrorError(f"{name} {stage}: {exc}") from None


def mirror(metadata, directory, *, session=None):
    token = os.environ.get("CNB_TOKEN", "")
    repo = os.environ.get("CNB_REPOSITORY", "ainiee-next/ainiee-next")
    parts = repo.split("/")
    if not token:
        raise MirrorError("CNB_TOKEN is required")
    if len(parts) < 2 or any(part in {"", ".", ".."} for part in parts):
        raise MirrorError("Invalid CNB_REPOSITORY")
    tag = metadata.get("tag_name")
    if not isinstance(tag, str) or not tag.strip():
        raise MirrorError("Release tag is required")
    if any(metadata.get(key) is not None and not isinstance(metadata[key], str) for key in ("name", "body")):
        raise MirrorError("Invalid release title or description")
    assets = _assets(metadata, Path(directory))
    base = "/" + "/".join(quote(part, safe="") for part in parts) + "/-/releases"
    by_tag = base + "/tags/" + quote(tag, safe="")
    marker = _marker(metadata)
    fields = {"name": metadata.get("name") or tag, "body": (metadata.get("body") or "") + "\n\n" + marker,
              "draft": True, "prerelease": metadata.get("prerelease") is True, "make_latest": "false"}
    owned = session is None
    session = session or requests.Session()
    stage = "release lookup"
    try:
        release = _api(session, "GET", by_tag, token, allow_404=True)
        if (release is not None and marker in (release.get("body") or "") and _complete(release, assets)
                and bool(release.get("draft")) == bool(metadata.get("draft"))
                and bool(release.get("prerelease")) == bool(metadata.get("prerelease"))):
            print("CNB release already mirrored:", json.dumps(tag, ensure_ascii=True))
            return
        if release is None:
            stage = "release creation"
            try:
                release = _api(session, "POST", base, token, attempts=1, payload={
                    **fields, "tag_name": tag,
                    "target_commitish": os.environ.get("CNB_TARGET_COMMITISH", "main")})
            except MirrorError as exc:
                # A lost create response may still have committed the release.
                release = _api(session, "GET", by_tag, token, allow_404=True)
                if release is None:
                    raise MirrorError(f"{exc}. Check the CNB branch and repo-release:rw permission") from None
        release_id = release.get("id")
        if not isinstance(release_id, (str, int)) or isinstance(release_id, bool) or not str(release_id):
            raise MirrorError("CNB release ID is missing")
        release_path = base + "/" + quote(str(release_id), safe="")
        stage = "draft update"
        _api(session, "PATCH", release_path, token, payload=fields)
        stage = "asset upload"
        ordered = sorted(assets.items(), key=lambda item: item[1][1])
        with ThreadPoolExecutor(max_workers=4 if owned else 1) as pool:
            tasks = [pool.submit(_upload_asset, release_path, token, name, path, size, None if owned else session)
                     for name, (path, size) in ordered]
            for task in tasks:
                task.result()
        stage = "asset verification"
        actual = _api(session, "GET", release_path, token)
        if not _complete(actual, assets):
            raise MirrorError("CNB release asset verification failed")
        stage = "publication"
        _api(session, "PATCH", release_path, token, payload={
            **fields, "draft": metadata.get("draft") is True,
            "make_latest": "false" if fields["prerelease"] or metadata.get("draft") is True else "true"})
        print("CNB release mirrored:", json.dumps(tag, ensure_ascii=True))
    except MirrorError as exc:
        raise MirrorError(f"{stage}: {exc}") from None
    finally:
        if owned:
            session.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--metadata", required=True, type=Path)
    parser.add_argument("--assets-dir", required=True, type=Path)
    args = parser.parse_args()
    try:
        metadata = json.loads(args.metadata.read_text(encoding="utf-8"))
        if not isinstance(metadata, dict):
            raise MirrorError("Release metadata must be an object")
        mirror(metadata, args.assets_dir)
        return 0
    except MirrorError as exc:
        print("::error::CNB mirror failed:", str(exc))
    except Exception:
        print("::error::CNB mirror failed: invalid input or local/network operation")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
