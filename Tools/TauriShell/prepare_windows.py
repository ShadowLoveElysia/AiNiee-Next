"""Stage the Windows desktop backend from distributable Git-tracked files."""
from __future__ import annotations

import argparse
import json
import os
import queue
from pathlib import Path
import re
import shutil
import subprocess
import socket
import tempfile
import threading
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


def project_version() -> str:
    data = json.loads((ROOT / "Resource/Version/version.json").read_text(encoding="utf-8"))
    match = re.search(r"(?:^|[ Vv])(\d+\.\d+\.\d+)(?:$|[^\d])", data["version"])
    if match is None:
        raise ValueError("Resource/Version/version.json does not contain a release version")
    return match.group(1)


def copy_runtime(source: Path, target: Path) -> None:
    if os.name != "nt":
        shutil.copytree(source, target, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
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
    if not (runtime_source / "python.exe").is_file():
        raise FileNotFoundError("A standalone Windows Python runtime is required")
    frontend = ROOT / "Tools/WebUI/dist"
    if not (frontend / "index.html").is_file():
        raise FileNotFoundError("Build Tools/WebUI before staging the desktop package")
    tracked = subprocess.check_output(
        ["git", "ls-files", "-z"], cwd=ROOT,
    ).decode("utf-8").split("\0")
    for path in filter(distributable, filter(None, tracked)):
        destination = output / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / path, destination)
    # Include the launcher during local validation before the new files are committed.
    launcher = output / "Tools/TauriShell/backend.py"
    launcher.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "Tools/TauriShell/backend.py", launcher)
    shutil.copytree(frontend, output / "Tools/WebUI/dist")
    copy_runtime(runtime_source, output / "runtime")
    version = project_version()
    (output / "build-info.json").write_text(
        json.dumps({"revision": revision, "version": version}, indent=2) + "\n", encoding="utf-8",
    )
    freeze = subprocess.check_output([
        "uv", "pip", "freeze", "--python", str(output / "runtime/python.exe"), "--no-config",
    ], cwd=ROOT, text=True, encoding="utf-8")
    (output / "requirements-windows.txt").write_text(freeze, encoding="utf-8")
    from PIL import Image
    icon = output.parent / "icon.ico"
    with Image.open(ROOT / "Tools/WebUI/public/logo.jpg") as image:
        image.convert("RGBA").save(icon, format="ICO", sizes=[(16, 16), (32, 32), (48, 48), (256, 256)])
    (output.parent / "tauri-build.conf.json").write_text(json.dumps({
        "version": version, "bundle": {"icon": [str(icon)]},
    }, indent=2) + "\n", encoding="utf-8")
    print(f"Staged AiNiee-Next {version}: {output}")


def check_backend(output: Path) -> None:
    """Verify a staged backend in a disposable workspace without starting model tasks."""
    test_root = ROOT / "tmp/test"
    test_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="windows-gui-", dir=test_root) as directory:
        workspace = Path(directory)
        for name in ("ModuleFolders", "PluginScripts", "I18N", "Tools", "Resource"):
            shutil.copytree(output / name, workspace / name)
        for name in ("ainiee_cli.py", "pyproject.toml", "README.md", "LICENSE"):
            shutil.copy2(output / name, workspace / name)
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
        environment = os.environ.copy()
        environment.update({
            "UV_PROJECT_ENVIRONMENT": str(output / "runtime"),
            "PYTHONPATH": str(workspace), "PYTHONUTF8": "1", "AINIEE_DESKTOP": "1",
            "PYTHONNOUSERSITE": "1",
        })
        environment.pop("PYTHONHOME", None)
        events: queue.Queue[str] = queue.Queue()
        with (workspace / "backend-check.log").open("w", encoding="utf-8") as log:
            process = subprocess.Popen(
                [str(output / "runtime/python.exe"), "-u", "-m", "Tools.TauriShell.backend", "--port", str(port)],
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
                opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                with opener.open(f"http://127.0.0.1:{port}/", timeout=10) as response:
                    if b'id="root"' not in response.read():
                        raise RuntimeError("Staged backend did not serve the new WebUI")
                with opener.open(f"http://127.0.0.1:{port}/api/version", timeout=10) as response:
                    json.load(response)
                worker_environment = {**environment, "AINIEE_BACKEND_WORKER": "1"}
                subprocess.run(
                    [str(output / "runtime/python.exe"), "ainiee_cli.py", "--help"],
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
    print("Backend readiness, new WebUI hosting, CLI worker entry and shutdown verified")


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
