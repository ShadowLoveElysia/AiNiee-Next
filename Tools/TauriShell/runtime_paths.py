"""Locate and inspect relocatable desktop Python runtimes."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import subprocess

_PLATFORMS = {"win32", "darwin", "linux"}
_ARCHITECTURES = {"x64": {"amd64", "x86_64"}, "arm64": {"arm64", "aarch64"}}

_PROBE = """import json, os, platform, sys
print(json.dumps({
    "python": os.path.realpath(sys.executable),
    "runtime": os.path.realpath(sys.base_prefix),
    "prefix": os.path.realpath(sys.prefix),
    "platform": sys.platform,
    "machine": platform.machine(),
    "version": ".".join(map(str, sys.version_info[:3])),
}))
"""


def _run(arguments: list[str], environment: dict[str, str]) -> str:
    try:
        result = subprocess.run(arguments, env=environment, stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8",
            timeout=30, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.SubprocessError) as exc:
        raise RuntimeError("Could not resolve or inspect the installed Python runtime") from exc
    return result.stdout.strip()


def _scope_root(path: Path) -> Path:
    root = path.resolve(strict=True)
    if not root.is_dir():
        raise ValueError("The runtime scope directory is unavailable")
    return root


def _environment(scope_root: Path) -> dict[str, str]:
    environment = os.environ.copy()
    environment.update({"UV_PYTHON_INSTALL_DIR": str(scope_root),
                        "PYTHONNOUSERSITE": "1", "PYTHONDONTWRITEBYTECODE": "1"})
    return environment


def _validate_request(request: str) -> None:
    if re.fullmatch(r"3\.12(?:\.\d+)?", request) is None:
        raise ValueError("Desktop builds require a Python 3.12 request")


def inspect_runtime(executable: Path, scope_root: Path, request: str = "3.12", *,
                    expected_platform: str | None = None,
                    expected_architecture: str | None = None) -> dict[str, str]:
    """Inspect a staged or relocated runtime directly, without invoking uv."""
    _validate_request(request)
    if expected_platform is not None and expected_platform not in _PLATFORMS:
        raise ValueError("The expected desktop platform is unsupported")
    if expected_architecture is not None and expected_architecture not in _ARCHITECTURES:
        raise ValueError("The expected desktop architecture must be x64 or arm64")
    scope = _scope_root(scope_root)
    executable = executable.resolve(strict=True)
    if not executable.is_file() or not executable.is_relative_to(scope):
        raise ValueError("The interpreter is outside this build's runtime scope")
    try:
        metadata = json.loads(_run([str(executable), "-I", "-B", "-c", _PROBE], _environment(scope)))
        if not isinstance(metadata, dict) or any(not isinstance(metadata.get(key), str)
                for key in ("python", "runtime", "prefix", "platform", "version")):
            raise ValueError("Invalid runtime metadata")
        runtime = Path(metadata["runtime"]).resolve(strict=True)
        actual_python = Path(metadata["python"]).resolve(strict=True)
        prefix = Path(metadata["prefix"]).resolve(strict=True)
    except (OSError, ValueError, TypeError) as exc:
        raise ValueError("The selected Python returned invalid runtime metadata") from exc
    if (not runtime.is_dir() or not runtime.is_relative_to(scope)
            or not actual_python.is_file() or not actual_python.is_relative_to(runtime)
            or not actual_python.samefile(executable) or prefix != runtime):
        raise ValueError("The selected Python is not a complete runtime inside this build's directory")
    version = metadata["version"]
    if re.fullmatch(r"3\.12\.\d+", version) is None or (request.count(".") == 2 and version != request):
        raise ValueError("The installed Python does not match the requested 3.12 version")
    if metadata["platform"] not in _PLATFORMS:
        raise ValueError("The selected Python platform is not supported by desktop builds")
    if expected_platform is not None and metadata["platform"] != expected_platform:
        raise ValueError("The packaged Python platform does not match the desktop target")
    if expected_architecture is not None:
        machine = metadata.get("machine")
        if not isinstance(machine, str) or machine.strip().casefold() not in _ARCHITECTURES[expected_architecture]:
            raise ValueError("The packaged Python architecture does not match the desktop target")
    return {"python": str(actual_python), "runtime": str(runtime),
            "platform": metadata["platform"], "version": version}


def find_runtime(install_dir: Path, request: str = "3.12", uv: str = "uv") -> dict[str, str]:
    """Find one uv-managed interpreter and inspect its complete runtime prefix."""
    _validate_request(request)
    managed_root = _scope_root(install_dir)
    executable_text = _run([uv, "python", "find", request, "--system", "--managed-python",
        "--resolve-links", "--no-project", "--no-config", "--no-python-downloads"], _environment(managed_root))
    if not executable_text or "\n" in executable_text or "\r" in executable_text:
        raise ValueError("uv did not identify exactly one Python executable")
    return inspect_runtime(Path(executable_text), managed_root, request)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--install-dir", type=Path, required=True)
    parser.add_argument("--request", default="3.12")
    parser.add_argument("--uv", default="uv")
    parser.add_argument("--github-output", type=Path)
    args = parser.parse_args()
    try:
        runtime = find_runtime(args.install_dir, args.request, args.uv)
    except (OSError, ValueError, RuntimeError) as exc:
        parser.error(str(exc))
    if any("\n" in value or "\r" in value for value in runtime.values()):
        parser.error("Runtime paths cannot contain line breaks")
    if args.github_output:
        with args.github_output.open("a", encoding="utf-8", newline="\n") as output:
            for key, value in runtime.items():
                output.write(f"{key}={value}\n")
    print(json.dumps(runtime, ensure_ascii=False))


if __name__ == "__main__":
    main()
