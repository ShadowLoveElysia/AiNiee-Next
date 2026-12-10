"""One media environment root shared by settings, installers and owned workers."""
from contextlib import contextmanager
import os
from pathlib import Path, PureWindowsPath
import tempfile

PROJECT_ROOT = Path(__file__).resolve().parents[2]
LOCATION_FILE_ENV = "AINIEE_DESKTOP_LOCATION_FILE"
RUNTIME_ROOT_ENV = "AINIEE_MEDIA_RUNTIME_ROOT"
_MAX_LOCATION_BYTES = 32768


def normalize_runtime_root(value: str) -> str:
    if not isinstance(value, str) or any(char in value for char in "\0\r\n"):
        raise ValueError("Choose an absolute media environment directory")
    value = value.strip()
    if not value:
        return ""
    if os.name == "nt":
        if any(char in value for char in '<>"|?*') or any(ord(char) < 32 for char in value):
            raise ValueError("The media environment directory contains invalid Windows path characters")
        if ":" in value and not (len(value) >= 2 and value[0].isalpha() and value[1] == ":" and ":" not in value[2:]):
            raise ValueError("The media environment directory contains an invalid Windows drive or filename")
        windows_path = PureWindowsPath(value)
        if str(windows_path).startswith("\\\\.\\"):
            raise ValueError("The media environment directory cannot use a Windows device namespace")
        if not windows_path.drive.startswith("\\\\") and any(PureWindowsPath(part).is_reserved() for part in windows_path.parts):
            raise ValueError("The media environment directory contains a reserved Windows device name")
    path = Path(value).expanduser()
    if not path.is_absolute():
        raise ValueError("Choose an absolute media environment directory")
    path = path.resolve()
    if path.exists() and not path.is_dir():
        raise ValueError("The media environment location must be a directory")
    return str(path)


def runtime_root_from_setting(value: str, *, project_root=PROJECT_ROOT) -> Path:
    value = normalize_runtime_root(value)
    return Path(value) if value else Path(project_root) / "Resource/MediaRuntime"


def _location_file() -> Path | None:
    value = os.environ.get(LOCATION_FILE_ENV, "").strip()
    if not value:
        return None
    path = Path(value).expanduser()
    if not path.is_absolute():
        raise ValueError("The desktop media location file must have an absolute path")
    return path.resolve()


def configured_runtime_root(preference: str = "") -> str:
    if RUNTIME_ROOT_ENV in os.environ:
        return normalize_runtime_root(os.environ[RUNTIME_ROOT_ENV])
    location = _location_file()
    if location is not None:
        try:
            with location.open("rb") as reader:
                content = reader.read(_MAX_LOCATION_BYTES + 1)
        except FileNotFoundError:
            pass
        except OSError as exc:
            raise ValueError("The saved desktop media environment location could not be read") from exc
        else:
            if len(content) > _MAX_LOCATION_BYTES:
                raise ValueError("The saved desktop media environment location is invalid")
            try:
                return normalize_runtime_root(content.decode("utf-8-sig").strip())
            except (UnicodeError, ValueError) as exc:
                raise ValueError("The saved desktop media environment location is invalid") from exc
    return normalize_runtime_root(preference)


def runtime_path(*parts, project_root=PROJECT_ROOT, legacy=None) -> Path:
    from ModuleFolders.Media.preferences import read_preferences
    settings = Path(project_root) / "Resource/media_overlay.json"
    selected = read_preferences(settings).get("runtime_root", "")
    if selected:
        return Path(selected).joinpath(*parts)
    return Path(legacy) if legacy is not None else runtime_root_from_setting("", project_root=project_root).joinpath(*parts)


def media_runtime_root(*, project_root=PROJECT_ROOT) -> Path:
    return runtime_path(project_root=project_root)


def runtime_cache_path(name, *, project_root=PROJECT_ROOT, legacy) -> Path:
    root = media_runtime_root(project_root=project_root)
    default = runtime_root_from_setting("", project_root=project_root)
    return Path(legacy) if root.resolve() == default.resolve() else root / "cache" / name


def _replace_location(path: Path, content: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(content)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


@contextmanager
def runtime_location_update(value: str):
    """Publish settings and the installer's location together, rolling back on failure."""
    value = normalize_runtime_root(value)
    location = _location_file()
    if location is None:
        yield
        return
    from ModuleFolders.Service.Agent.ExternalAgentWriterLease import _interprocess_lock
    with _interprocess_lock(location):
        try:
            previous = location.read_bytes()
        except FileNotFoundError:
            previous = None
        _replace_location(location, (value + "\n").encode("utf-8") if value else b"")
        try:
            yield
        except BaseException:
            if previous is None:
                location.unlink(missing_ok=True)
            else:
                _replace_location(location, previous)
            raise
