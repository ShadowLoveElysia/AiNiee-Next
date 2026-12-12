"""Stage standalone desktop backends; retain the original Windows CLI entry point."""
from __future__ import annotations

import argparse
from collections.abc import Callable
import http.cookiejar
import json
import os
import platform
import sys
import queue
from pathlib import Path
import re
import shutil
import subprocess
import socket
import tempfile
import threading
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
CODE_DIRECTORIES = (
    "ModuleFolders/", "PluginScripts/", "I18N/", "Docs/",
    "Tools/APIServer/", "Tools/MCPServer/", "Tools/Skills/",
    "Tools/Bootstrap/", "Tools/Converters/", "Tools/Ebook/",
)
RESOURCE_DIRECTORIES = (
    "Resource/Diagnostic/", "Resource/Models/", "Resource/Prompt/",
    "Resource/Regex/", "Resource/Version/", "Resource/platforms/",
)
FILES = {
    "ainiee_cli.py", "pyproject.toml", "README.md", "LICENSE",
    "Tools/__init__.py", "Resource/common_issues.json",
    "Resource/rules_profiles/default.json",
}


def distributable(path: str) -> bool:
    parts = Path(path).parts
    if "__pycache__" in parts or path.endswith((".pyc", ".lock", ".log")):
        return False
    return (path in FILES or path.startswith(CODE_DIRECTORIES + RESOURCE_DIRECTORIES)
            or (path.startswith("Tools/Agent/") and path.endswith((".py", ".mjs", ".md"))))


def tracked_files() -> list[str]:
    environment = {key: value for key, value in os.environ.items() if not key.startswith("GIT_CONFIG_")}
    return list(filter(None, subprocess.check_output(
        ["git", "ls-files", "-z"], cwd=ROOT, env=environment,
    ).decode("utf-8").split("\0")))


def project_version() -> str:
    data = json.loads((ROOT / "Resource/Version/version.json").read_text(encoding="utf-8"))
    match = re.search(r"(?:^|[ Vv])(\d+\.\d+\.\d+B?)(?:$|[^\dA-Za-z])", data["version"])
    if match is None:
        raise ValueError("Resource/Version/version.json does not contain a release version")
    return match.group(1)


def tauri_version(version: str) -> str:
    return version[:-1] + "-beta.0" if version.endswith("B") else version


def runtime_python(runtime: Path, platform_name: str | None = None) -> Path:
    platform_name = platform_name or sys.platform
    if platform_name not in {"win32", "darwin", "linux"}:
        raise ValueError("Unsupported desktop platform")
    return runtime / ("python.exe" if platform_name == "win32" else "bin/python3")


def copy_runtime(source: Path, target: Path) -> None:
    if os.name != "nt":
        source = source.resolve()
        links = [(path.relative_to(source), path.resolve(strict=True)) for path in source.rglob("*") if path.is_symlink()]
        if any(not destination.is_relative_to(source) for _, destination in links):
            raise ValueError("Standalone Python links must stay inside its runtime")
        shutil.copytree(source, target, symlinks=True, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
        for relative, destination in links:
            copied = target / relative
            if copied.is_symlink() and os.path.isabs(os.readlink(copied)):
                copied.unlink()
                copied.symlink_to(os.path.relpath(target / destination.relative_to(source), copied.parent),
                                  target_is_directory=destination.is_dir())
        return
    result = subprocess.run([
        "robocopy", str(source), str(target), "/E", "/MT:16", "/R:2", "/W:1", "/XJ",
        "/XD", "__pycache__", "/XF", "*.pyc", "/NFL", "/NDL", "/NJH", "/NJS",
    ], stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    if result.returncode >= 8:
        raise RuntimeError(f"Windows runtime copy failed (robocopy exit {result.returncode})")


def prepare(runtime_source: Path, output: Path, revision: str) -> None:
    output = output.resolve()
    if not output.is_relative_to((ROOT / "tmp").resolve()):
        raise ValueError("The staging directory must be inside the project tmp directory")
    if output.exists() and any(output.iterdir()):
        raise FileExistsError("Use an empty staging directory")
    if not runtime_python(runtime_source).is_file():
        raise FileNotFoundError("A standalone Python runtime for this platform is required")
    frontend = ROOT / "Tools/WebUI/dist"
    if not (frontend / "index.html").is_file():
        raise FileNotFoundError("Build Tools/WebUI before staging the desktop package")
    tracked = tracked_files()
    for path in filter(distributable, filter(None, tracked)):
        destination = output / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / path, destination)
    # These entry points must also be present during local, uncommitted validation.
    for name in ("backend.py", "update_handoff.py"):
        launcher = output / "Tools/TauriShell" / name
        launcher.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / "Tools/TauriShell" / name, launcher)
    shutil.copytree(frontend, output / "Tools/WebUI/dist")
    copy_runtime(runtime_source, output / "runtime")
    version = project_version()
    (output / "build-info.json").write_text(
        json.dumps({"revision": revision, "commit": revision, "version": version,
                    "platform": sys.platform, "architecture": platform.machine()}, indent=2) + "\n", encoding="utf-8",
    )
    freeze = subprocess.check_output([
        "uv", "pip", "freeze", "--python", str(runtime_python(output / "runtime")), "--no-config",
    ], cwd=ROOT, text=True, encoding="utf-8")
    (output / "requirements-runtime.txt").write_text(freeze, encoding="utf-8")
    if sys.platform == "win32":
        (output / "requirements-windows.txt").write_text(freeze, encoding="utf-8")
    from PIL import Image
    extension = {"win32": "ico", "darwin": "icns", "linux": "png"}[sys.platform]
    icon = output.parent / ("icon." + extension)
    icons = [str(icon)]
    with Image.open(ROOT / "Tools/WebUI/public/logo.jpg") as image:
        image = image.convert("RGBA")
        if extension == "ico":
            image.save(icon, format="ICO", sizes=[(16, 16), (32, 32), (48, 48), (256, 256)])
        else:
            # Keep PNG within linuxdeploy's supported sizes; macOS also needs PNG for codegen.
            icon_size = 1024 if extension == "icns" else 512
            image = image.resize((icon_size, icon_size), Image.Resampling.LANCZOS)
            image.save(icon, format=extension.upper())
            if sys.platform == "darwin":
                window_icon = output.parent / "icon.png"
                image.resize((512, 512), Image.Resampling.LANCZOS).save(window_icon, format="PNG")
                icons.append(str(window_icon))
    (output.parent / "tauri-build.conf.json").write_text(json.dumps({
        "version": tauri_version(version), "bundle": {"icon": icons, "resources": {
            "../../../tmp/windows-gui/backend/": None, output.as_posix() + "/": "backend/",
        }},
    }, indent=2) + "\n", encoding="utf-8")
    print(f"Staged AiNiee-Next {version} for {sys.platform}: {output}")



def _check_gui_metadata(opener, origin: str, output: Path) -> None:
    """Exercise authenticated GUI metadata under the same five-second bound as the UI."""
    bootstrap = urllib.request.Request(origin + "/api/session/bootstrap", method="POST", headers={"Origin": origin})
    with opener.open(bootstrap, timeout=5) as response:
        if response.status != 204:
            raise RuntimeError("Staged backend did not establish a browser session")
    payloads = {}
    for path in ("/api/gui/about", "/api/gui/updates/preferences"):
        started = time.monotonic()
        with opener.open(origin + path, timeout=5) as response:
            payloads[path] = json.load(response)
        if time.monotonic() - started >= 5:
            raise RuntimeError("Staged GUI metadata exceeded its response deadline")
    about = payloads["/api/gui/about"]
    preferences = payloads["/api/gui/updates/preferences"]
    version = json.loads((output / "Resource/Version/version.json").read_text(encoding="utf-8"))["version"]
    build = json.loads((output / "build-info.json").read_text(encoding="utf-8"))
    commit = build.get("commit", build.get("revision"))
    commit = commit if isinstance(commit, str) and re.fullmatch(r"[0-9a-f]{40}", commit) else None
    about_fields = {"project_name", "project_url", "logo_url", "current_version", "current_commit", "desktop", "installation_kind"}
    if (not isinstance(about, dict) or set(about) != about_fields or about.get("project_name") != "AiNiee-Next"
            or about.get("project_url") != "https://github.com/ShadowLoveElysia/AiNiee-Next"
            or about.get("logo_url") != "/logo.jpg" or about.get("current_version") != version
            or about.get("current_commit") != commit or about.get("desktop") is not True
            or about.get("installation_kind") not in {"portable", "installer"}):
        raise RuntimeError("Staged About metadata does not match the packaged application")
    if (not isinstance(preferences, dict) or set(preferences) != {"source", "channel", "auto_check", "revision"}
            or preferences["source"] not in {"github", "cnb"}
            or preferences["channel"] not in {"stable", "beta", "dev"}
            or type(preferences["auto_check"]) is not bool or not isinstance(preferences["revision"], str)
            or not 0 < len(preferences["revision"]) <= 128):
        raise RuntimeError("Staged GUI update preferences have an invalid response contract")


def check_backend(output: Path, *, ready_check: Callable[[str], None] | None = None) -> None:
    """Verify a staged backend in a disposable workspace without starting model tasks."""
    output = output.resolve()
    test_root = ROOT / "tmp/test"
    test_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="windows-gui-", dir=test_root) as directory:
        workspace = Path(directory)
        for name in ("ModuleFolders", "PluginScripts", "I18N", "Tools", "Resource"):
            shutil.copytree(output / name, workspace / name)
        for name in ("ainiee_cli.py", "pyproject.toml", "README.md", "LICENSE", "build-info.json"):
            shutil.copy2(output / name, workspace / name)
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
        environment = os.environ.copy()
        environment.update({
            "UV_PROJECT_ENVIRONMENT": str(output / "runtime"),
            "PYTHONPATH": str(workspace), "PYTHONUTF8": "1", "AINIEE_DESKTOP": "1",
            "PYTHONNOUSERSITE": "1", "PYTHONDONTWRITEBYTECODE": "1",
        })
        environment.pop("PYTHONHOME", None)
        events: queue.Queue[str] = queue.Queue()
        with (workspace / "backend-check.log").open("w", encoding="utf-8") as log:
            process = subprocess.Popen(
                [str(runtime_python(output / "runtime")), "-u", "-m", "Tools.TauriShell.backend", "--port", str(port)],
                cwd=workspace, env=environment, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=log, text=True, encoding="utf-8",
            )
            def read_events() -> None:
                for line in process.stdout:
                    events.put(line)
                events.put('{"event":"exited"}')
            reader = threading.Thread(target=read_events, daemon=True)
            reader.start()
            try:
                message = json.loads(events.get(timeout=120))
                if message.get("event") != "ready" or message.get("pid") != process.pid:
                    raise RuntimeError("Staged backend did not become ready: " + str(message.get("code", "exited")))
                origin = f"http://127.0.0.1:{port}"
                opener = urllib.request.build_opener(urllib.request.ProxyHandler({}),
                                                     urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
                with opener.open(origin + "/", timeout=10) as response:
                    if b'id="root"' not in response.read():
                        raise RuntimeError("Staged backend did not serve the new WebUI")
                with opener.open(f"http://127.0.0.1:{port}/api/version", timeout=10) as response:
                    json.load(response)
                _check_gui_metadata(opener, origin, output)
                if ready_check:
                    ready_check(origin)
                worker_environment = {**environment, "AINIEE_BACKEND_WORKER": "1"}
                subprocess.run(
                    [str(runtime_python(output / "runtime")), "ainiee_cli.py", "--help"],
                    cwd=workspace, env=worker_environment, stdout=log, stderr=log,
                    check=True, timeout=45,
                )
            finally:
                if process.poll() is None:
                    try:
                        process.stdin.write("shutdown\n")
                        process.stdin.flush()
                    except (BrokenPipeError, OSError):
                        pass
                try:
                    process.stdin.close()
                except (BrokenPipeError, OSError):
                    pass
                try:
                    process.wait(timeout=45)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=10)
                    raise RuntimeError("Staged backend did not stop after desktop shutdown") from None
                finally:
                    reader.join(timeout=2)
                    process.stdout.close()
            if process.returncode != 0:
                raise RuntimeError("Staged backend exited with a failure status")
    print("Backend readiness, new WebUI hosting, authenticated About/preferences, CLI worker entry and shutdown verified")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime-source", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=ROOT / "tmp/windows-gui/backend")
    parser.add_argument("--revision", default=None)
    parser.add_argument("--check", action="store_true", help="Smoke-check the staged backend")
    args = parser.parse_args()
    revision = args.revision or subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True,
    ).strip()
    prepare(args.runtime_source.resolve(), args.output, revision)
    if args.check:
        check_backend(args.output.resolve())


if __name__ == "__main__":
    main()
