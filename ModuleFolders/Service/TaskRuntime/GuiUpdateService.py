"""GUI-only release selection, preferences and confirmed update jobs."""
from __future__ import annotations

from collections import OrderedDict
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import quote, urljoin, urlparse
import uuid

import requests
import psutil

from ModuleFolders.Infrastructure.DownloadProgress import stream_response
from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as config
from ModuleFolders.Infrastructure.Update.GuiSourceInstaller import install_source_archive
from ModuleFolders.Infrastructure.Update.GuiUpdateManifest import (
    SCHEMA, DEV_RELEASE_TAG, DESKTOP_MANIFEST, WEB_MANIFEST, WEB_ASSET,
    DESKTOP_PORTABLE, DESKTOP_INSTALLER, MANGA_ASSET,
)
from ModuleFolders.Infrastructure.Update.GuiUpdateSources import (
    UPDATE_SOURCES, DOWNLOAD_HOSTS, cnb_download_url,
)
from ModuleFolders.Infrastructure.Update.UpdateManager import UpdateManager
from ModuleFolders.Service.TaskRuntime.jobs import CancelledJob, CommittedResult, JobFailure, get_job_manager
from ModuleFolders.Service.TaskRuntime.processes import OwnedProcessTree, launch_options, mark_worker_environment

_CHANNELS = {"stable", "beta", "dev"}
_MIRROR_FILES = {".github/workflows/cnb-sync.yml", ".github/scripts/cnb_release.py"}
_SHA = re.compile(r"[0-9a-f]{40}")
_DIGEST = re.compile(r"[0-9a-f]{64}")
_VERSION = re.compile(r"(?i)(?:^|\s|v)(\d+)\.(\d+)\.(\d+)(B)?$")
_MAX_PACKAGE = 2 * 1024 ** 3


class GuiUpdateError(ValueError):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _mirror_only(files):
    return isinstance(files, list) and 0 < len(files) <= len(_MIRROR_FILES) and all(
        isinstance(item, dict) and item.get("filename") in _MIRROR_FILES
        and item.get("previous_filename", item["filename"]) in _MIRROR_FILES for item in files
    )


def _version(value):
    match = _VERSION.search(str(value).strip())
    if not match:
        return None
    return tuple(map(int, match.group(1, 2, 3))) + (0 if match.group(4) else 1,)


def _cancelled(cancel):
    if cancel.is_set():
        raise CancelledJob()


def _progress(report, stage, completed=0, total=None, message=""):
    report({"stage": stage, "completed": completed, "total": total,
            "percent": min(100, completed * 100 / total) if total else None, "message": message})


class GuiUpdateService:
    def __init__(self, project_root=None, *, job_manager=None):
        self.root = Path(project_root or config.PROJECT_ROOT).resolve()
        self.updater = UpdateManager(None)
        self.updater.project_root = str(self.root)
        self.updater.RELEASES_URL += "?per_page=100"
        self.jobs = job_manager or get_job_manager()
        self._lock = threading.RLock()
        self._targets = OrderedDict()
        self._requests = OrderedDict()

    @property
    def desktop(self):
        return os.environ.get("AINIEE_DESKTOP") == "1"

    @property
    def installation_kind(self):
        if not self.desktop:
            return "source"
        executable = Path(os.environ.get("AINIEE_DESKTOP_EXE", ""))
        return "installer" if executable.is_file() and (executable.parent / "uninstall.exe").is_file() else "portable"

    def _git_commit(self):
        if not (self.root / ".git").exists():
            return None
        environment = {key: value for key, value in os.environ.items() if not key.startswith("GIT_CONFIG_")}
        owner_id = mark_worker_environment(environment, nested=True)
        options = launch_options()
        if os.name == "nt":
            options["creationflags"] |= subprocess.CREATE_NO_WINDOW
        try:
            # Git for Windows can launch a child that retains PIPE handles after its launcher exits.
            # File output and the existing owned-tree cleanup keep timeout handling bounded.
            with tempfile.TemporaryFile() as output:
                launched_at = time.time()
                process = subprocess.Popen(["git", "rev-parse", "HEAD"], cwd=self.root, env=environment,
                    stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.DEVNULL, **options)
                owner = OwnedProcessTree(process, owner_id=owner_id, launched_at=launched_at)
                try:
                    process.wait(timeout=3)
                    if process.returncode != 0:
                        return None
                    output.seek(0)
                    value = output.read(128).decode("ascii", errors="replace").strip().lower()
                    return value if _SHA.fullmatch(value) else None
                finally:
                    owner.terminate(timeout=1)
        except (OSError, subprocess.SubprocessError, psutil.Error):
            return None

    def current_commit(self):
        git_head = None if self.desktop else self._git_commit()
        paths = [self.root / "Resource/Version/gui_update_state.json"]
        if self.desktop or git_head is None:
            paths.insert(0, self.root / "build-info.json")
        for path in paths:
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                value = str(data.get("commit", data.get("revision", ""))).lower()
                if _SHA.fullmatch(value):
                    if path.name == "gui_update_state.json" and data.get("git_head") != git_head:
                        continue
                    return value
            except (OSError, ValueError, AttributeError):
                continue
        return git_head

    def about(self):
        return {"project_name": "AiNiee-Next", "project_url": f"https://github.com/{UpdateManager.GITHUB_REPO}",
                "logo_url": "/logo.jpg", "current_version": self.updater.get_local_version_full(),
                "current_commit": self.current_commit(), "desktop": self.desktop,
                "installation_kind": self.installation_kind}

    @staticmethod
    def _preferences(root):
        channel = root.get("gui_update_channel", "stable")
        source = root.get("gui_update_source", "github")
        return {"channel": channel if channel in _CHANNELS else "stable",
                "source": source if isinstance(source, str) and source in UPDATE_SOURCES else "github",
                "auto_check": root.get("gui_auto_check_updates") is True,
                "revision": config.config_revision(root)}

    def preferences(self):
        with config.config_transaction():
            return self._preferences(config.load_root_config(strict=True))

    def save_preferences(self, channel, auto_check, expected_revision, source="github"):
        self._channel(channel)
        self._source(source)
        with config.config_transaction():
            root = config.load_root_config(strict=True)
            if config.config_revision(root) != expected_revision:
                raise config.ConfigConflictError()
            root["gui_update_source"] = source
            root["gui_update_channel"] = channel
            root["gui_auto_check_updates"] = auto_check
            config.save_root_config(root)
            return self._preferences(config.load_root_config(strict=True))

    @staticmethod
    def _channel(channel):
        if channel not in _CHANNELS:
            raise GuiUpdateError("Unknown GUI update channel", 422)

    @staticmethod
    def _source(source):
        if not isinstance(source, str) or source not in UPDATE_SOURCES:
            raise GuiUpdateError("Unknown GUI update source", 422)

    def _release(self, releases, channel):
        if channel == "dev":
            return next((row for row in releases if row.get("tag_name") == DEV_RELEASE_TAG and not row.get("draft")), None)
        candidates = []
        for row in releases:
            tag = str(row.get("tag_name", ""))
            parsed = _version(tag)
            if row.get("draft") or not parsed or "web-dist" in tag.lower():
                continue
            if channel == "stable" and (row.get("prerelease") or tag.upper().endswith("B")):
                continue
            if channel == "beta":
                if not tag.upper().endswith("B"):
                    continue
                # Reuse the existing beta classifier after excluding unrelated prereleases.
                if not self.updater._select_main_prerelease([{**row, "prerelease": True, "assets": []}]):
                    continue
            candidates.append(row)
        return max(candidates, key=lambda row: (_version(row["tag_name"]), str(row.get("published_at", ""))), default=None)

    def _official_url(self, value, *, asset=False):
        if not isinstance(value, str):
            raise GuiUpdateError("The update metadata contains an invalid download address", 502)
        parsed = urlparse(value)
        prefix = f"/{UpdateManager.GITHUB_REPO}/releases/"
        if parsed.scheme != "https" or parsed.hostname != "github.com" or parsed.username or parsed.password or parsed.port not in (None, 443):
            raise GuiUpdateError("The update metadata contains an untrusted download address", 502)
        if not parsed.path.startswith(prefix) or (asset and "/download/" not in parsed.path) or parsed.fragment or parsed.query:
            raise GuiUpdateError("The update metadata contains an unexpected download address", 502)
        return value

    def _open(self, url, *, source="github"):
        self._source(source)
        hosts = DOWNLOAD_HOSTS[source]
        current = url
        for _ in range(6):
            parsed = urlparse(current)
            allowed = parsed.hostname in hosts
            if parsed.scheme != "https" or not allowed or parsed.username or parsed.password or parsed.port not in (None, 443):
                raise GuiUpdateError("The update download redirected to an untrusted host", 502)
            headers = {"User-Agent": "AiNiee-Next-Updater"} if source == "cnb" else self.updater._github_headers()
            response = requests.get(current, headers=headers, stream=True,
                                    timeout=(10, 20), allow_redirects=False)
            if response.status_code in (301, 302, 303, 307, 308):
                destination = response.headers.get("Location", "")
                response.close()
                current = urljoin(current, destination)
                continue
            try:
                response.raise_for_status()
            except BaseException:
                response.close()
                raise
            return response
        raise GuiUpdateError("Too many update download redirects", 502)

    def _json(self, url):
        with self._open(url) as response:
            content = bytearray()
            for chunk in response.iter_content(65536):
                content.extend(chunk)
                if len(content) > 1024 * 1024:
                    raise GuiUpdateError("Update metadata exceeds its size limit", 502)
            try:
                return json.loads(content)
            except ValueError as exc:
                raise GuiUpdateError("Invalid update metadata", 502) from exc

    def _artifact(self, release, channel, commit, *, source="github", mirror_head=False):
        if self.desktop and sys.platform != "win32":
            return None, "当前平台请通过发布页面下载对应的桌面包，再手动替换或安装。"
        kind = self.installation_kind
        manifest_name = DESKTOP_MANIFEST if self.desktop else WEB_MANIFEST
        package_name = {"source": WEB_ASSET, "portable": DESKTOP_PORTABLE, "installer": DESKTOP_INSTALLER}[kind]
        return self._release_package(release, channel, commit, manifest_name, package_name, source, mirror_head)

    def manga_package(self, channel, source):
        self._channel(channel)
        self._source(source)
        releases, error = self.updater._fetch_releases_safe(timeout=10)
        if error:
            raise GuiUpdateError("无法获取漫画扩展的发布信息，请检查网络。", 502)
        release = self._release(releases, channel)
        if not release:
            raise GuiUpdateError("当前更新通道还没有可用版本。", 404)
        package, reason = self._release_package(release, channel, None, WEB_MANIFEST, MANGA_ASSET, source)
        if not package:
            raise GuiUpdateError(reason, 404)
        return package

    def _release_package(self, release, channel, commit, manifest_name, package_name, source, mirror_head=False):
        assets = {row.get("name"): row for row in release.get("assets", []) if isinstance(row, dict)}
        if manifest_name not in assets or package_name not in assets:
            return None, "对应的更新包尚未发布，请稍后检查或前往项目发布页。"
        manifest_url = self._official_url(assets[manifest_name].get("browser_download_url"), asset=True)
        manifest = self._json(manifest_url)
        if not isinstance(manifest, dict) or manifest.get("schema") != SCHEMA or manifest.get("channel") != channel:
            raise GuiUpdateError("The update manifest does not match the selected channel", 502)
        built_commit = str(manifest.get("commit", "")).lower()
        if not _SHA.fullmatch(built_commit):
            raise GuiUpdateError("The update manifest is missing its source commit", 502)
        if channel == "dev" and commit is not None and built_commit != commit:
            comparison = self._json(
                f"https://api.github.com/repos/{UpdateManager.GITHUB_REPO}/compare/{built_commit}...{commit}?per_page=1"
            ) if mirror_head else None
            if not (isinstance(comparison, dict) and comparison.get("status") == "ahead"
                    and _mirror_only(comparison.get("files"))):
                return None, "最新提交的更新包仍在构建中，请稍后再检查。"
        if channel != "dev" and _version(manifest.get("version")) != _version(release.get("tag_name")):
            raise GuiUpdateError("The update manifest version does not match the selected release", 502)
        descriptors = manifest.get("assets", [])
        matching = [row for row in descriptors if isinstance(row, dict) and row.get("name") == package_name] if isinstance(descriptors, list) else []
        if len(matching) != 1:
            raise GuiUpdateError("The update manifest does not identify exactly one package", 502)
        artifact = matching[0]
        digest, size = artifact.get("sha256"), artifact.get("size")
        if not isinstance(digest, str) or not _DIGEST.fullmatch(digest) or type(size) is not int or not 0 < size <= _MAX_PACKAGE:
            raise GuiUpdateError("The update package has invalid integrity metadata", 502)
        if assets[package_name].get("size") != size:
            raise GuiUpdateError("The published update package size does not match its manifest", 502)
        url = self._official_url(assets[package_name].get("browser_download_url"), asset=True)
        if source == "cnb":
            url = cnb_download_url(release["tag_name"], package_name)
        return {"url": url, "name": package_name, "sha256": digest, "size": size, "commit": built_commit}, None

    def check(self, channel, source="github"):
        self._channel(channel)
        self._source(source)
        about = self.about()
        result = {"channel": channel, "source": source, "current_version": about["current_version"],
                  "current_commit": about["current_commit"], "update_available": False, "target": None}
        releases, error = self.updater._fetch_releases_safe(timeout=10)
        if error:
            raise GuiUpdateError("无法获取 GitHub 更新，请检查网络后重试。", 502)
        release = self._release(releases, channel)
        commit = None
        mirror_head = False
        if channel == "dev":
            data = self._json(f"https://api.github.com/repos/{UpdateManager.GITHUB_REPO}/commits/main")
            commit = str(data.get("sha", "")).lower() if isinstance(data, dict) else ""
            if not _SHA.fullmatch(commit):
                raise GuiUpdateError("GitHub did not provide a valid main commit", 502)
            mirror_head = _mirror_only(data.get("files"))
            if commit == about["current_commit"]:
                return result
            title = f"开发版 {commit[:7]}"
            notes = str(data.get("commit", {}).get("message", ""))
            url = f"https://github.com/{UpdateManager.GITHUB_REPO}/commit/{commit}"
            version, tag = title, DEV_RELEASE_TAG
        else:
            if release is None:
                return result
            version = str(release["tag_name"])
            if (_version(version) or (0,)) <= (_version(about["current_version"]) or (0,)):
                return result
            info = self.updater._build_release_info(release)
            title, notes, tag = info["name"] or version, info["body"], version
            url = f"https://github.com/{UpdateManager.GITHUB_REPO}/releases/tag/{quote(version, safe='')}"
        artifact, reason = None, "最新提交的更新包仍在构建中，请稍后再检查。"
        if release:
            artifact, reason = self._artifact(release, channel, commit, source=source, mirror_head=mirror_head)
        if channel == "dev" and artifact and artifact["commit"] != commit:
            if artifact["commit"] == about["current_commit"]:
                return result
            version = title = f"开发版 {artifact['commit'][:7]}"
            url = f"https://github.com/{UpdateManager.GITHUB_REPO}/commit/{artifact['commit']}"
            notes = str(release.get("body") or "")
        commit = artifact["commit"] if artifact else commit
        target = {"id": uuid.uuid4().hex, "source": source, "version": version, "tag": tag, "commit": commit, "title": title,
                  "notes": notes, "url": url, "installable": artifact is not None, "unavailable_reason": reason,
                  "installation_kind": self.installation_kind}
        with self._lock:
            self._targets[target["id"]] = {"created": time.monotonic(), "channel": channel, "source": source,
                                            "target": target, "artifact": artifact}
            while len(self._targets) > 32:
                self._targets.popitem(last=False)
        return {**result, "update_available": True, "target": deepcopy(target)}

    def start(self, channel, target_id, request_id, confirmed, source="github"):
        self._channel(channel)
        self._source(source)
        if confirmed is not True:
            raise GuiUpdateError("Explicit update confirmation is required", 409)
        with self._lock:
            previous = self._requests.get(request_id)
            if previous:
                if previous.get("cancelled"):
                    raise GuiUpdateError("This update request was cancelled", 409)
                if (previous["channel"], previous["target_id"], previous.get("source", "github")) != (channel, target_id, source):
                    raise GuiUpdateError("The update request id is already bound to another target", 409)
                return self.jobs.status(previous["job_id"])
            record = self._targets.get(target_id)
            if not record or time.monotonic() - record["created"] > 1800 or record["channel"] != channel or record.get("source", "github") != source:
                raise GuiUpdateError("Update check expired. Check for updates again.", 409)
            preferences = self.preferences()
            if preferences["channel"] != channel or preferences["source"] != source:
                raise GuiUpdateError("The selected update source or channel changed. Check for updates again.", 409)
            if not record["artifact"]:
                raise GuiUpdateError("This target does not have an installable update package", 409)
            self._request_room()
            snapshot = deepcopy(record)
            job = self.jobs.start("gui-update", lambda cancel, report: self._apply(snapshot, cancel, report),
                                  metadata={"channel": channel, "source": source, "version": record["target"]["version"]},
                                  exclusive=True, with_progress=True)
            self._requests[request_id] = {"channel": channel, "source": source, "target_id": target_id, "job_id": job["job_id"], "created": time.monotonic()}
            self._trim_requests()
            return job

    def _trim_requests(self):
        for key, record in list(self._requests.items()):
            if time.monotonic() - record["created"] <= 1800:
                continue
            try:
                running = record.get("job_id") and self.jobs.status(record["job_id"])["running"]
            except KeyError:
                running = False
            if not running:
                del self._requests[key]

    def _request_room(self):
        self._trim_requests()
        if len(self._requests) >= 128:
            raise GuiUpdateError("The update request limit has been reached. Try again later.", 429)

    def request_status(self, request_id):
        with self._lock:
            record = self._requests.get(request_id)
            if not record or not record.get("job_id"):
                raise KeyError("Unknown update request")
            return self.jobs.status(record["job_id"])

    def cancel_request(self, request_id):
        with self._lock:
            record = self._requests.get(request_id)
            if not record or not record.get("job_id"):
                if not record:
                    self._request_room()
                    self._requests[request_id] = {"cancelled": True, "created": time.monotonic()}
                return {"cancel_requested": True, "job": None}
            state = self.jobs.cancel(record["job_id"])
        # Resolve a handoff finishing concurrently with cancellation before acknowledging it.
        deadline = time.monotonic() + 25
        while state["running"] and time.monotonic() < deadline:
            time.sleep(.05)
            state = self.jobs.status(state["job_id"])
        return {"cancel_requested": state["status"] in {"stopping", "stopped"}, "job": state}

    def download_verified(self, artifact, source, work, cancel, report):
        _cancelled(cancel)
        destination = work / artifact["name"]
        _progress(report, "downloading", message="正在下载更新包")
        with self._open(artifact["url"], source=source) as response:
            stream_response(response, str(destination), name="GUI update", cancel=cancel,
                            max_bytes=artifact["size"], emit=lambda event: _progress(
                                report, "downloading", event.get("downloaded_bytes", 0), event.get("total_bytes"), "正在下载更新包"))
        _cancelled(cancel)
        if destination.stat().st_size != artifact["size"]:
            raise ValueError("Package size mismatch")
        digest, completed = hashlib.sha256(), 0
        with destination.open("rb") as reader:
            for chunk in iter(lambda: reader.read(1024 * 1024), b""):
                _cancelled(cancel)
                digest.update(chunk)
                completed += len(chunk)
                _progress(report, "verifying", completed, artifact["size"], "正在校验更新包")
        if digest.hexdigest() != artifact["sha256"]:
            raise JobFailure("integrity_error", "更新包校验失败，未应用更新。请重新检查更新。")
        return destination

    def _apply(self, record, cancel, report):
        artifact, target = record["artifact"], record["target"]
        source = record.get("source", "github")
        if self.desktop and sys.platform != "win32":
            raise JobFailure("unsupported_desktop_update", "当前平台请从项目发布页面下载对应桌面包。")
        parent = self.root / "tmp/gui-updates"
        if not parent.resolve().is_relative_to(self.root):
            raise JobFailure("unsafe_staging", "更新暂存目录无效。")
        parent.mkdir(parents=True, exist_ok=True)
        work = Path(tempfile.mkdtemp(prefix="download-", dir=parent))
        retain = False
        try:
            destination = self.download_verified(artifact, source, work, cancel, report)
            receipt = {"source": source, "sha256": artifact["sha256"], "version": target["version"], "commit": artifact["commit"]}
            _cancelled(cancel)
            if target["installation_kind"] == "source":
                state = {"channel": record["channel"], "source": source, "version": target["version"],
                         "commit": artifact["commit"], "git_head": self._git_commit()}
                result = install_source_archive(destination, self.root, cancel,
                    lambda stage, completed, total: _progress(report, stage, completed, total), update_state=state)
            else:
                if not self.desktop or target["installation_kind"] != self.installation_kind:
                    raise JobFailure("desktop_context_changed", "桌面安装方式已变化，请重新检查更新。")
                from Tools.TauriShell.update_handoff import prepare_portable_update, launch_installer_update
                helper = prepare_portable_update if target["installation_kind"] == "portable" else launch_installer_update
                result = helper(destination, receipt, cancel, report)
                retain = result.get("action") == "installer_launched"
            return CommittedResult({**result, "version": target["version"], "commit": artifact["commit"]})
        except InterruptedError:
            if cancel.is_set():
                raise CancelledJob()
            raise JobFailure("download_interrupted", "更新包下载中断，请稍后重试。")
        except (CancelledJob, JobFailure):
            raise
        except (requests.RequestException, GuiUpdateError) as exc:
            if source == "cnb":
                raise JobFailure("download_failed", "CNB 下载失败，镜像可能尚未同步。请稍后重试或切换至 GitHub 下载。") from exc
            raise JobFailure("download_failed", "无法下载更新包，请检查网络后重试。") from exc
        except (OSError, ValueError, RuntimeError) as exc:
            raise JobFailure("update_failed", "更新未能完成。已尝试恢复原文件，请检查本地诊断信息后重试。") from exc
        finally:
            if not retain and work.resolve().is_relative_to(parent.resolve()):
                shutil.rmtree(work)


_service = None
_service_lock = threading.Lock()


def get_gui_update_service():
    global _service
    with _service_lock:
        if _service is None:
            _service = GuiUpdateService()
        return _service
