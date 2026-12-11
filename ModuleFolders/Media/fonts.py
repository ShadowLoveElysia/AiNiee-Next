"""Installed font families usable by the host's desktop subtitle window."""
from functools import lru_cache
import os
from pathlib import Path
import platform
import struct
import subprocess


_FONT_SUFFIXES = {".ttf", ".ttc", ".otf", ".otc"}


def _windows_font_paths() -> list[Path]:
    if platform.system().lower() != "windows":
        return []
    try:
        import winreg
    except ImportError:
        return []

    font_root = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
    local_app_data = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
    roots = (
        (winreg.HKEY_LOCAL_MACHINE, font_root),
        (winreg.HKEY_CURRENT_USER, local_app_data / "Microsoft" / "Windows" / "Fonts"),
    )
    paths: list[Path] = []
    for hive, relative_root in roots:
        try:
            with winreg.OpenKey(hive, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts") as key:
                for index in range(winreg.QueryInfoKey(key)[1]):
                    try:
                        _, value, _ = winreg.EnumValue(key, index)
                    except OSError:
                        continue
                    if not isinstance(value, str):
                        continue
                    path = Path(os.path.expandvars(value))
                    if not path.is_absolute():
                        path = relative_root / path
                        if not path.is_file():
                            path = font_root / value
                    paths.append(path)
        except OSError:
            continue
    return paths


def _fontconfig_paths() -> list[Path]:
    try:
        result = subprocess.run(
            ["fc-list", "--format", "%{file}\n"],
            check=False,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=4,
        )
    except (OSError, subprocess.SubprocessError, UnicodeError):
        return []
    if result.returncode != 0:
        return []
    return [Path(line).expanduser() for line in result.stdout.splitlines() if line.strip()]


def _system_font_directories() -> list[Path]:
    home = Path.home()
    system_name = platform.system().lower()
    if system_name == "darwin":
        return [Path("/System/Library/Fonts"), Path("/Library/Fonts"), home / "Library" / "Fonts"]
    if system_name == "windows":
        local_app_data = Path(os.environ.get("LOCALAPPDATA", home / "AppData" / "Local"))
        return [
            Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts",
            local_app_data / "Microsoft" / "Windows" / "Fonts",
        ]
    return [Path("/usr/share/fonts"), Path("/usr/local/share/fonts"), home / ".local" / "share" / "fonts", home / ".fonts"]


def _available_font_paths(paths: list[Path]) -> tuple[Path, ...]:
    available: dict[str, Path] = {}
    for path in paths:
        try:
            if path.suffix.lower() in _FONT_SUFFIXES and path.is_file():
                available.setdefault(os.path.normcase(str(path.resolve())), path)
        except OSError:
            continue
    return tuple(available.values())


def _system_font_paths() -> tuple[Path, ...]:
    for discover in (_windows_font_paths, _fontconfig_paths):
        paths = _available_font_paths(discover())
        if paths:
            return paths
    discovered: list[Path] = []
    for directory in _system_font_directories():
        try:
            discovered.extend(directory.rglob("*"))
        except OSError:
            continue
    return _available_font_paths(discovered)


def _collection_faces(path: Path) -> int:
    with path.open("rb") as stream:
        header = stream.read(12)
    if header[:4] != b"ttcf":
        return 1
    if len(header) != 12:
        return 0
    return min(struct.unpack(">I", header[8:12])[0], 256)


@lru_cache(maxsize=1)
def installed_font_families() -> tuple[str, ...]:
    from PIL import ImageFont

    families: dict[str, str] = {}
    for path in _system_font_paths():
        try:
            faces = _collection_faces(path)
        except OSError:
            continue
        # Collections may contain distinct families such as YaHei and YaHei UI.
        for index in range(faces):
            try:
                family = ImageFont.truetype(str(path), size=12, index=index).getname()[0].strip()
            except (OSError, ValueError):
                continue
            if family and not family.startswith("@"):
                families.setdefault(family.casefold(), family)
    if not families:
        raise RuntimeError("No installed font families were found")
    return tuple(sorted(families.values(), key=str.casefold))
