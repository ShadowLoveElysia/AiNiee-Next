"""Shared project preferences for TUI and desktop live translation."""

import json
import os
from pathlib import Path
import re
import sys
import tempfile
import hashlib
import threading
from ModuleFolders.Service.Agent.ExternalAgentWriterLease import _interprocess_lock
from ModuleFolders.Media.runtime_paths import configured_runtime_root, normalize_runtime_root, runtime_location_update

_PREFERENCES_LOCK = threading.RLock()


class PreferenceConflict(ValueError):
    pass


def preferences_revision(path=None) -> str:
    path = Path(path or SETTINGS_PATH)
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest()
    except FileNotFoundError:
        return "missing"

PROJECT_ROOT = Path(__file__).resolve().parents[2]
SETTINGS_PATH = PROJECT_ROOT / "Resource/media_overlay.json"
DEFAULTS = {
    "opacity": 88, "font_size": 26, "font_family": "PingFang SC" if sys.platform == "darwin" else "Microsoft YaHei UI", "font_bold": True,
    "translation_color": "#ffffff", "source_color": "#c8d4e5", "background_color": "#101827",
    "stroke_width": 2, "stroke_color": "#000000", "show_source": True, "topmost": True,
    "locked": False, "width": 900, "height": 240, "family": "index", "source": "ja",
    "target": "zh", "device": "auto", "runtime_python": "", "runtime_root": "",
    "package_source": "nju",
    "recognizer": "sensevoice", "recognition_device": "auto",
    "asr_endpoint": "http://127.0.0.1:8001/v1",
    "context_segments": 0, "recording": False,
    "cache_ram_mib": 3072,
    "record_directory": str(PROJECT_ROOT / "Resource/MediaRecords"),
    "glossary_profiles": {}, "glossary_profile": "", "chat_character_limit": 0,
    "video_subtitle_mode": "",
    "video_recognizer": "sensevoice", "video_translation_family": "index",
    "video_asr_mode": "local", "video_translation_mode": "local",
    "video_encoder": "auto",
    "cloud_asr_endpoint": "", "cloud_asr_model": "", "cloud_asr_api_key": "",
}
RANGES = {"opacity": (0, 100), "font_size": (16, 48), "stroke_width": (0, 6),
          "width": (360, 2400), "height": (120, 1000),
          "context_segments": (0, 3), "chat_character_limit": (0, 1000)}
from ModuleFolders.Media.model_catalog import TRANSLATION_MODELS
from ModuleFolders.Media.compute import device_choices, model_device_choices
from ModuleFolders.Media.asr_catalog import RECOGNITION_MODELS

CHOICES = {"family": tuple(model.key for model in TRANSLATION_MODELS), "source": ("auto", "ja", "en", "ko", "zh", "yue"),
           "target": ("zh", "en", "ja", "ko"), "device": device_choices(), "package_source": ("nju", "official"),
           "recognizer": tuple(model.key for model in RECOGNITION_MODELS),
           "video_subtitle_mode": ("", "soft", "hard"),
           "video_recognizer": tuple(model.key for model in RECOGNITION_MODELS),
           "video_translation_family": tuple(model.key for model in TRANSLATION_MODELS),
           "video_asr_mode": ("local", "cloud"), "video_translation_mode": ("local", "cloud"),
           "video_encoder": ("auto", "libx264", "h264_nvenc", "h264_qsv", "h264_amf", "h264_videotoolbox"),
           "recognition_device": ("auto", "cpu", "mps", "metal") if sys.platform == 'darwin' else ("auto", "cpu", "cuda:0", "vulkan")}


def max_cache_ram_mib() -> int:
    """Return half of physical RAM as the device-specific cache ceiling."""
    try:
        import psutil
        total = int(psutil.virtual_memory().total)
    except (ImportError, OSError, AttributeError, TypeError, ValueError):
        try:
            total = int(os.sysconf("SC_PHYS_PAGES")) * int(os.sysconf("SC_PAGE_SIZE"))
        except (AttributeError, OSError, TypeError, ValueError):
            total = 8 * 1024 ** 3
    return max(1, total // 2 // (1024 ** 2))


def format_cache_ram_mib(value: int) -> str:
    """Format the cache budget compactly for settings tables and status text."""
    value = int(value)
    return "Off" if value == 0 else f"{value / 1024:.1f}G"


def default_model_root() -> str:
    if os.environ.get("AINIEE_MEDIA_MODEL_ROOT"):
        return os.environ["AINIEE_MEDIA_MODEL_ROOT"]
    ssd = Path("G:/AiNiee-Models")
    return str(ssd if os.name == "nt" and ssd.is_dir() else PROJECT_ROOT / "tmp/models")


def read_preferences(path=SETTINGS_PATH) -> dict:
    data = {**DEFAULTS, "model_root": default_model_root()}
    cache_default = min(DEFAULTS["cache_ram_mib"], max_cache_ram_mib())
    try:
        saved = json.loads(Path(path).read_text(encoding="utf-8"))
        if isinstance(saved, dict):
            data.update(saved)
    except (OSError, ValueError):
        pass
    data["runtime_root"] = configured_runtime_root(data.get("runtime_root", ""))
    data.pop("history_segments", None)
    if data.get("video_subtitle_mode") not in CHOICES["video_subtitle_mode"]:
        data["video_subtitle_mode"] = ""
    from ModuleFolders.Media.glossary import validate_profiles
    try:
        data["glossary_profiles"] = validate_profiles(data.get("glossary_profiles", {}))
    except ValueError:
        data["glossary_profiles"] = {}
    if data.get("glossary_profile") not in data["glossary_profiles"]:
        data["glossary_profile"] = ""
    try:
        data["chat_character_limit"] = validate_preference("chat_character_limit", data.get("chat_character_limit", 0))
    except (ValueError, TypeError):
        data["chat_character_limit"] = 0
    try:
        data["cache_ram_mib"] = validate_preference("cache_ram_mib", data.get("cache_ram_mib", DEFAULTS["cache_ram_mib"]))
    except (ValueError, TypeError):
        data["cache_ram_mib"] = cache_default
    if data.get("package_source") not in CHOICES["package_source"]:
        data["package_source"] = DEFAULTS["package_source"]
    for key in ('recognizer', 'recognition_device', 'video_recognizer', 'video_asr_mode', 'video_translation_mode', 'video_encoder'):
        if data.get(key) not in CHOICES[key]:
            data[key] = DEFAULTS[key]
    if data.get("video_translation_family") not in CHOICES["video_translation_family"]:
        data["video_translation_family"] = DEFAULTS["video_translation_family"]
    try:
        from ModuleFolders.Media.gguf_asr import asr_device_choices
        if data['recognition_device'] not in asr_device_choices(data['recognizer']):
            data['recognition_device'] = 'auto'
    except (ImportError, ModuleNotFoundError):
        pass
    if data.get("device") not in device_choices():
        data["device"] = "auto"
    try:
        if data["device"] not in model_device_choices(data.get("family", "index")):
            data["device"] = "auto"
    except ValueError:
        pass
    if sys.platform == "darwin":
        if data.get("font_family") in {"Microsoft YaHei UI", "Segoe UI"}:
            data["font_family"] = "PingFang SC"
        if re.match(r"^[A-Za-z]:[\\/]", str(data.get("model_root", ""))):
            data["model_root"] = default_model_root()
        if re.match(r"^[A-Za-z]:[\\/]", str(data.get("record_directory", ""))):
            data["record_directory"] = DEFAULTS["record_directory"]
    return data


def validate_preference(key: str, value):
    if key == "runtime_root":
        return normalize_runtime_root(value)
    if key.startswith("cloud_asr_"):
        if not isinstance(value, str) or any(char in value for char in "\r\n"):
            raise ValueError("Invalid cloud ASR setting")
        value = value.strip()
        if key == "cloud_asr_endpoint" and value:
            from ModuleFolders.Media.cloud_asr import validate_cloud_settings
            validate_cloud_settings(value, "model", "placeholder")
        elif key == "cloud_asr_model" and len(value) > 256:
            raise ValueError("Cloud ASR model name is too long")
        elif key == "cloud_asr_api_key" and len(value) > 8192:
            raise ValueError("Cloud ASR API key is too long")
    elif key == "cache_ram_mib":
        if isinstance(value, bool):
            raise ValueError("integer")
        value = int(value)
        if not 0 <= value <= max_cache_ram_mib():
            raise ValueError(f"0–{max_cache_ram_mib()} MiB")
    elif key in RANGES:
        value = int(value)
        low, high = RANGES[key]
        if not low <= value <= high:
            raise ValueError(f"{low}–{high}")
    elif key in CHOICES:
        if value not in CHOICES[key]:
            raise ValueError(" / ".join(CHOICES[key]))
    elif key.endswith("color"):
        if not isinstance(value, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
            raise ValueError("#RRGGBB")
    elif key in DEFAULTS and isinstance(DEFAULTS[key], bool):
        if not isinstance(value, bool):
            raise ValueError("bool")
    elif not isinstance(value, str) or not value.strip():
        raise ValueError("empty")
    return value


def save_preferences(changes: dict, path=SETTINGS_PATH, *, expected_revision=None) -> str:
    with _PREFERENCES_LOCK, _interprocess_lock(Path(path)):
        if expected_revision is not None and expected_revision != preferences_revision(path):
            raise PreferenceConflict("Media settings changed; reload before saving")
        _save_preferences(changes, path)
        return preferences_revision(path)


def _save_preferences(changes: dict, path) -> None:
    path = Path(path)
    data = read_preferences(path)
    data.update(changes)
    if "runtime_root" in changes:
        data["runtime_root"] = normalize_runtime_root(changes["runtime_root"])
    data.pop("history_segments", None)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(data, stream, ensure_ascii=False, indent=2)
        if "runtime_root" in changes:
            with runtime_location_update(data["runtime_root"]):
                os.replace(temporary, path)
        else:
            os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
