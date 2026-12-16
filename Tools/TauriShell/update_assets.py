"""Stamp releases and produce checksummed GUI/new-WebUI update assets."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import shutil
import tarfile
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from ModuleFolders.Infrastructure.Update.GuiUpdateManifest import (
    SCHEMA, DEV_RELEASE_TAG, DESKTOP_INSTALLER, DESKTOP_MANIFEST, DESKTOP_PORTABLE, WEB_ASSET, WEB_MANIFEST, MANGA_ASSET,
)
from prepare_windows import distributable, project_version, tauri_version, tracked_files


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def current_commit() -> str:
    environment = {key: value for key, value in os.environ.items() if not key.startswith("GIT_CONFIG_")}
    return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, env=environment, text=True).strip()


def stamp(tag: str) -> None:
    match = re.fullmatch(r"[Vv]?(\d+\.\d+\.\d+B?)", tag)
    if not match:
        raise ValueError("Release tags must be Vx.y.z or Vx.y.zB")
    version = match.group(1)
    native = tauri_version(version)
    path = ROOT / "Resource/Version/version.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    data["version"] = "AiNiee-Next V" + version
    write_json(path, data)
    for relative in ("package.json", "package-lock.json", "src-tauri/tauri.conf.json"):
        path = ROOT / "Tools/TauriShell" / relative
        data = json.loads(path.read_text(encoding="utf-8"))
        data["version"] = native
        if relative == "package-lock.json":
            data["packages"][""]["version"] = native
        write_json(path, data)
    for filename, pattern in (
        ("Cargo.toml", r'(\[package\][\s\S]*?\nversion\s*=\s*")[^"]+'),
        ("Cargo.lock", r'(name = "ainiee-next-desktop"\nversion = ")[^"]+'),
    ):
        path = ROOT / "Tools/TauriShell/src-tauri" / filename
        text, count = re.subn(pattern, lambda match: match.group(1) + native,
                              path.read_text(encoding="utf-8"), count=1)
        if count != 1:
            raise ValueError("Desktop version metadata is missing")
        path.write_text(text, encoding="utf-8")


def manifest(output: Path, names: tuple[str, ...], filename: str, channel: str, commit: str) -> None:
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("A full commit SHA is required")
    assets = []
    for name in names:
        path = output / name
        digest = hashlib.sha256()
        with path.open("rb") as reader:
            for chunk in iter(lambda: reader.read(1024 * 1024), b""):
                digest.update(chunk)
        assets.append({"name": name, "sha256": digest.hexdigest(), "size": path.stat().st_size})
    write_json(output / filename, {"schema": SCHEMA, "channel": channel,
                                  "version": project_version(), "commit": commit, "assets": assets})


def manga_bundle(wheel: Path, output: Path) -> None:
    if not re.fullmatch(r"ainiee_manga-[0-9]+\.[0-9]+\.[0-9]+-py3-none-any\.whl", wheel.name):
        raise ValueError("Expected one universal ainiee-manga wheel")
    with zipfile.ZipFile(wheel) as archive:
        if archive.testzip() or not {"ainiee_manga/cli.py", "ainiee_manga/api.py",
                                     "ainiee_manga/__init__.py"}.issubset(archive.namelist()):
            raise ValueError("Incomplete manga worker wheel")
    # The universal wheel is a ZIP, independent of the application update.
    shutil.copyfile(wheel, output / MANGA_ASSET)


def web_bundle(output: Path, channel: str, commit: str, manga_wheel: Path | None = None) -> None:
    if not (ROOT / "Tools/WebUI/dist/index.html").is_file():
        raise FileNotFoundError("Build the new WebUI before creating its update bundle")
    output.mkdir(parents=True, exist_ok=True)
    files = [path for path in tracked_files() if distributable(path)]
    # Include the maintained shell/source for source installations without bundling build caches.
    files.extend(path for path in tracked_files() if path.startswith(("Tools/TauriShell/", "Tools/WebUI/"))
                 and "node_modules" not in Path(path).parts and "target" not in Path(path).parts
                 and "dist" not in Path(path).parts and not path.endswith((".log", ".pyc")))
    with zipfile.ZipFile(output / WEB_ASSET, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for relative in sorted(set(files)):
            archive.write(ROOT / relative, "AiNiee-Next/" + relative)
        for file in sorted((ROOT / "Tools/WebUI/dist").rglob("*")):
            if file.is_symlink():
                raise ValueError("WebUI build assets cannot be symlinks")
            if file.is_file():
                archive.write(file, "AiNiee-Next/" + file.relative_to(ROOT).as_posix())
        archive.writestr("AiNiee-Next/build-info.json", json.dumps({
            "version": project_version(), "commit": commit, "revision": commit, "channel": channel,
        }) + "\n")
    if manga_wheel:
        manga_bundle(manga_wheel, output)
        from ModuleFolders.Infrastructure.MangaModelCatalog import manifest as model_manifest

        pin = os.environ.get("MANGA_COMMIT", "")
        if pin and not re.fullmatch("[a-fA-F0-9]{40}", pin):
            raise ValueError("Invalid manga revision")
        catalog = {**model_manifest(), "extension_commit": pin, "wheel": manga_wheel.name,
                   "extension_sha256": hashlib.sha256(manga_wheel.read_bytes()).hexdigest()}
        (output / "manga-models.json").write_text(
            json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    manifest(output, (WEB_ASSET, MANGA_ASSET, "manga-models.json") if manga_wheel else (WEB_ASSET,), WEB_MANIFEST, channel, commit)


def clean_native_output() -> None:
    target = ROOT / "Tools/TauriShell/src-tauri/target/release/bundle"
    expected = (ROOT / "Tools/TauriShell/src-tauri/target").resolve()
    if not expected.is_relative_to(ROOT.resolve()) or not target.resolve().is_relative_to(expected):
        raise ValueError("The native output directory escapes this checkout")
    if target.is_symlink() or (hasattr(target, "is_junction") and target.is_junction()):
        raise ValueError("The native output directory cannot be a link")
    if target.exists():
        shutil.rmtree(target)


def _one_bundle(directory: Path, suffix: str) -> Path:
    candidates = list(directory.glob("*" + suffix))
    if len(candidates) != 1:
        raise ValueError(f"Expected one native {suffix} bundle")
    return candidates[0]


def _verify_packaged_backend(directory: Path, target: str, arch: str) -> None:
    from prepare_windows import check_backend, runtime_python
    from runtime_paths import inspect_runtime
    runtime = directory / "runtime"
    if not runtime.resolve().is_relative_to(directory.resolve()):
        raise ValueError("The packaged runtime escapes its backend")
    expected_platform = {"macos": "darwin", "linux": "linux"}[target]
    info = json.loads((directory / "build-info.json").read_text(encoding="utf-8"))
    aliases = {"arm64": {"arm64", "aarch64"}, "x64": {"x86_64", "amd64"}}[arch]
    if (info.get("version") != project_version() or info.get("commit") != current_commit()
            or info.get("platform") != expected_platform or str(info.get("architecture", "")).lower() not in aliases):
        raise ValueError("The native bundle does not match this checkout")
    inspect_runtime(runtime_python(runtime, expected_platform), runtime,
                    expected_platform=expected_platform, expected_architecture=arch)
    check_backend(directory)


def native_bundle(bundle_root: Path, output: Path, target: str, arch: str, channel: str, commit: str) -> None:
    if (target, arch) not in {("macos", "arm64"), ("linux", "x64")}:
        raise ValueError("Unsupported native desktop architecture")
    if commit != current_commit():
        raise ValueError("The native manifest commit does not match this checkout")
    output.mkdir(parents=True, exist_ok=True)
    prefix = f"AiNiee-Next-{target}-{arch}"
    if target == "macos":
        app = _one_bundle(bundle_root / "macos", ".app")
        _verify_packaged_backend(app / "Contents/Resources/backend", target, arch)
        for path in app.rglob("*"):
            if path.is_symlink() and (os.path.isabs(os.readlink(path)) or not path.resolve().is_relative_to(app.resolve())):
                raise ValueError("The application contains a non-relocatable link")
        dmg = _one_bundle(bundle_root / "dmg", ".dmg")
        names = (prefix + ".dmg", prefix + ".app.tar.gz")
        shutil.copy2(dmg, output / names[0])
        with tarfile.open(output / names[1], "w:gz", dereference=False) as archive:
            archive.add(app, arcname=app.name)
    else:
        image = _one_bundle(bundle_root / "appimage", ".AppImage")
        deb = _one_bundle(bundle_root / "deb", ".deb")
        verify = ROOT / "tmp/test"
        verify.mkdir(parents=True, exist_ok=True)
        import tempfile
        with tempfile.TemporaryDirectory(prefix="test_native_linux_", dir=verify) as directory:
            work = Path(directory)
            subprocess.run([str(image.resolve()), "--appimage-extract"], cwd=work, check=True,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=180)
            subprocess.run(["dpkg-deb", "--extract", str(deb.resolve()), str(work / "deb")], check=True, timeout=180)
            for tree in (work / "squashfs-root", work / "deb"):
                metadata = list(tree.rglob("backend/build-info.json"))
                if len(metadata) != 1:
                    raise ValueError("The native Linux bundle must contain one backend")
                _verify_packaged_backend(metadata[0].parent, target, arch)
        names = (prefix + ".AppImage", prefix + ".deb")
        shutil.copy2(image, output / names[0])
        shutil.copy2(deb, output / names[1])
    manifest(output, names, f"gui-update-manifest-{target}-{arch}.json", channel, commit)
    data = json.loads((output / f"gui-update-manifest-{target}-{arch}.json").read_text(encoding="utf-8"))
    (output / f"SHA256SUMS-{target}-{arch}.txt").write_text(
        "".join(row["sha256"] + "  " + row["name"] + "\n" for row in data["assets"]), encoding="ascii")


def workflow_context() -> None:
    event = os.environ.get("GITHUB_EVENT_NAME", "")
    tag = os.environ.get("RELEASE_TAG", "")
    commit = current_commit()
    if event == "release":
        stamp(tag)
        channel = "beta" if tag.endswith("B") else "stable"
        publish_tag = tag
    else:
        channel = "dev"
        publish_tag = DEV_RELEASE_TAG if os.environ.get("GITHUB_REF") == "refs/heads/main" else ""
    with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as writer:
        for key, value in {"commit": commit, "channel": channel, "publish_tag": publish_tag}.items():
            writer.write(f"{key}={value}\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("context")
    commands.add_parser("clean-native")
    release = commands.add_parser("stamp")
    release.add_argument("--release-tag", required=True)
    for name in ("desktop", "web", "native"):
        command = commands.add_parser(name)
        command.add_argument("--output", type=Path, required=True)
        command.add_argument("--channel", choices=("stable", "beta", "dev"), required=True)
        command.add_argument("--commit", default=None)
        if name == "web":
            command.add_argument("--manga-wheel", type=Path)
        if name == "native":
            command.add_argument("--bundle-root", type=Path, required=True)
            command.add_argument("--platform", choices=("macos", "linux"), required=True)
            command.add_argument("--arch", choices=("arm64", "x64"), required=True)
    args = parser.parse_args()
    if args.command == "context":
        workflow_context()
    elif args.command == "clean-native":
        clean_native_output()
    elif args.command == "stamp":
        stamp(args.release_tag)
    else:
        commit = args.commit or current_commit()
        if args.command == "native":
            native_bundle(args.bundle_root, args.output, args.platform, args.arch, args.channel, commit)
        elif args.command == "web":
            web_bundle(args.output, args.channel, commit, args.manga_wheel)
        else:
            manifest(args.output, (DESKTOP_PORTABLE, DESKTOP_INSTALLER), DESKTOP_MANIFEST, args.channel, commit)


if __name__ == "__main__":
    main()
