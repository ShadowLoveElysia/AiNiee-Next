import copy
import hashlib
import os
import threading
from contextlib import contextmanager
from pathlib import Path

try:
    import rapidjson as json
except ModuleNotFoundError:
    import json

from ModuleFolders.Infrastructure.LLMRequester.SdkRequestMode import sync_sdk_request_mode_config
from ModuleFolders.Infrastructure.TaskConfig.default_config import DEFAULT_CONFIG
from ModuleFolders.Infrastructure.TaskConfig.AgentBatchSettings import AGENT_MAX_BATCHES_KEY, validate_agent_max_batches
from ModuleFolders.Service.Agent.ExternalAgentWriterLease import _interprocess_lock


PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
RESOURCE_PATH = os.path.join(PROJECT_ROOT, "Resource")
ROOT_CONFIG_FILE = os.path.join(RESOURCE_PATH, "config.json")
PROFILES_PATH = os.path.join(RESOURCE_PATH, "profiles")
RULES_PROFILES_PATH = os.path.join(RESOURCE_PATH, "rules_profiles")
PRESET_PATH = os.path.join(RESOURCE_PATH, "platforms", "preset.json")

RULE_DATA_KEYS = (
    "pre_translation_data",
    "post_translation_data",
    "prompt_dictionary_data",
    "exclusion_list_data",
    "characterization_data",
    "world_building_content",
    "world_building_history",
    "writing_style_content",
    "writing_style_history",
    "translation_example_data",
)

RULE_SWITCH_KEYS = (
    "pre_translation_switch",
    "post_translation_switch",
    "prompt_dictionary_switch",
    "exclusion_list_switch",
    "characterization_switch",
    "world_building_switch",
    "writing_style_switch",
    "translation_example_switch",
)

RULE_PROFILE_KEYS = RULE_DATA_KEYS + RULE_SWITCH_KEYS

PROFILE_ORIGIN_KEY = "profile_origin"
PROFILE_ORIGIN_MANUAL = "manual"
PROFILE_ORIGIN_EXTERNAL_AGENT = "external_agent_guided"
PROFILE_METADATA_KEYS = {PROFILE_ORIGIN_KEY}

ROOT_ONLY_KEYS = {
    "gui_update_channel",
    "gui_update_source",
    "gui_auto_check_updates",
    "active_profile",
    "active_rules_profile",
    "wizard_completed",
    "recent_projects",
    "plugin_enables",
    "stream_api_cache",
    "external_agent_onboarding",
    "external_agent_onboarding_status",
}

_CONFIG_LOCK = threading.RLock()
_TRANSACTION = threading.local()


@contextmanager
def config_transaction():
    """Lock the root, settings and rules as one unit, including nested calls."""
    with _CONFIG_LOCK:
        if getattr(_TRANSACTION, "active", False):
            yield
            return
        lock_target = Path(ROOT_CONFIG_FILE).resolve().parent / "automation_progress" / "config"
        with _interprocess_lock(lock_target):
            _TRANSACTION.active = True
            try:
                yield
            finally:
                _TRANSACTION.active = False


class ConfigConflictError(ValueError):
    def __init__(self):
        super().__init__("Configuration changed. Reload it before saving.")


def config_revision(root: dict) -> str:
    profile, _ = resolve_profile_path(PROFILES_PATH, get_active_profile_name(root))
    rules, _ = resolve_profile_path(RULES_PROFILES_PATH, get_active_rules_profile_name(root), allow_none=True)
    tokens = []
    paths = [ROOT_CONFIG_FILE, PRESET_PATH, profile, rules]
    for selected, directory in ((profile, PROFILES_PATH), (rules, RULES_PROFILES_PATH)):
        if selected and not os.path.exists(selected):
            paths.append(resolve_profile_path(directory, "default")[0])
    for path in paths:
        if not path:
            continue
        try:
            stat = os.stat(path)
            tokens.append((path, stat.st_ino, stat.st_mtime_ns, stat.st_size))
        except FileNotFoundError:
            tokens.append((path, None))
    return hashlib.sha256(repr(tokens).encode()).hexdigest()


class _ConfigSnapshot(dict):
    """Remember the caller's baseline without exporting metadata as settings."""
    def __init__(self, data):
        super().__init__(data)
        self.baseline = copy.deepcopy(data)


_ABSENT = object()


def _apply_edits(current: dict, before: dict, edited: dict) -> dict:
    result = current.copy()
    for key in before.keys() | edited.keys():
        old, new = before.get(key, _ABSENT), edited.get(key, _ABSENT)
        if old == new:
            continue
        latest = current.get(key, _ABSENT)
        if isinstance(new, dict) and isinstance(latest, dict) and (old is _ABSENT or isinstance(old, dict)):
            result[key] = _apply_edits(latest, {} if old is _ABSENT else old, new)
        elif latest != old and latest != new:
            raise ConfigConflictError()
        elif new is _ABSENT:
            result.pop(key, None)
        else:
            result[key] = new
    return result


def profile_origin_for_new_profile(config: dict | None) -> str:
    """Return provenance for a newly created profile without copying base metadata."""
    if isinstance(config, dict) and config.get("external_agent_onboarding_status") == "accepted":
        return PROFILE_ORIGIN_EXTERNAL_AGENT
    return PROFILE_ORIGIN_MANUAL


def atomic_write_json(path: str, data: dict) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp_path = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
    try:
        with open(tmp_path, "w", encoding="utf-8") as writer:
            json.dump(data, writer, indent=4, ensure_ascii=False)
        os.replace(tmp_path, path)
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def load_json_file(path: str, default=None):
    if default is None:
        default = {}
    if not os.path.exists(path) or os.path.getsize(path) == 0:
        return copy.deepcopy(default)
    with open(path, "r", encoding="utf-8-sig") as reader:
        data = json.load(reader)
    return data if isinstance(data, dict) else copy.deepcopy(default)


def deep_merge(base: dict, overlay: dict) -> dict:
    result = copy.deepcopy(base or {})
    if not isinstance(overlay, dict):
        return result
    for key, value in overlay.items():
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = deep_merge(result[key], value)
        else:
            result[key] = copy.deepcopy(value)
    return result


def sanitize_profile_name(name: str, *, allow_none: bool = False) -> str:
    profile_name = str(name or "").strip().strip('"').strip("'")
    if allow_none and profile_name == "None":
        return "None"

    invalid_chars = '<>:"/\\|?*\0'
    for char in invalid_chars:
        profile_name = profile_name.replace(char, "_")
    profile_name = profile_name.strip().strip(".")

    if not profile_name:
        raise ValueError("Profile name cannot be empty")
    if profile_name in (".", ".."):
        raise ValueError("Invalid profile name")
    if not allow_none and profile_name == "None":
        raise ValueError("Reserved profile name")
    return profile_name


def resolve_profile_path(base_dir: str, name: str, *, allow_none: bool = False) -> tuple[str, str]:
    profile_name = sanitize_profile_name(name, allow_none=allow_none)
    if allow_none and profile_name == "None":
        return "", profile_name

    base_real = os.path.realpath(base_dir)
    path = os.path.realpath(os.path.join(base_real, f"{profile_name}.json"))
    if os.path.commonpath([base_real, path]) != base_real:
        raise ValueError("Profile path escapes profile directory")
    return path, profile_name


def load_root_config(*, strict=False) -> dict:
    try:
        root_config = load_json_file(ROOT_CONFIG_FILE, {})
    except Exception:
        if strict:
            raise
        root_config = {}

    if "active_profile" not in root_config:
        root_config["active_profile"] = "default"
    if "active_rules_profile" not in root_config:
        root_config["active_rules_profile"] = "default"
    return _ConfigSnapshot(root_config)


def save_root_config(root_config: dict) -> None:
    with config_transaction():
        if isinstance(root_config, _ConfigSnapshot):
            merged = _apply_edits(load_root_config(strict=True), root_config.baseline, root_config)
            atomic_write_json(ROOT_CONFIG_FILE, merged)
            root_config.baseline = copy.deepcopy(dict(root_config))
        else:
            atomic_write_json(ROOT_CONFIG_FILE, root_config or {})


def get_config_mode() -> tuple[str, dict]:
    if not os.path.exists(ROOT_CONFIG_FILE):
        return "profile", {"active_profile": "default", "active_rules_profile": "default"}
    root_config = load_root_config()
    return "profile", root_config


def get_active_profile_name(root_config: dict | None = None) -> str:
    root_config = root_config if isinstance(root_config, dict) else load_root_config()
    try:
        return sanitize_profile_name(root_config.get("active_profile", "default"))
    except ValueError:
        return "default"


def get_active_rules_profile_name(root_config: dict | None = None) -> str:
    root_config = root_config if isinstance(root_config, dict) else load_root_config()
    try:
        return sanitize_profile_name(root_config.get("active_rules_profile", "default"), allow_none=True)
    except ValueError:
        return "default"


def load_master_preset() -> dict:
    preset = {}
    try:
        preset = load_json_file(PRESET_PATH, {})
    except Exception:
        preset = {}
    return deep_merge(DEFAULT_CONFIG, preset)


def default_rules_payload() -> dict:
    return {
        "pre_translation_data": [],
        "post_translation_data": [],
        "prompt_dictionary_data": [],
        "exclusion_list_data": [],
        "characterization_data": [],
        "world_building_content": "",
        "world_building_history": [],
        "writing_style_content": "",
        "writing_style_history": [],
        "translation_example_data": [],
        "pre_translation_switch": False,
        "post_translation_switch": False,
        "prompt_dictionary_switch": False,
        "exclusion_list_switch": False,
        "characterization_switch": False,
        "world_building_switch": False,
        "writing_style_switch": False,
        "translation_example_switch": False,
    }


def _rule_value_has_content(key: str, value) -> bool:
    if key in ("world_building_content", "writing_style_content"):
        return bool(str(value or "").strip())
    return bool(value)


def normalize_rules_payload(payload: dict, *, infer_missing_switches: bool = True) -> dict:
    normalized = default_rules_payload()
    if isinstance(payload, dict):
        for key in RULE_DATA_KEYS:
            if key in payload:
                normalized[key] = payload[key]
        for key in RULE_SWITCH_KEYS:
            if key in payload:
                normalized[key] = bool(payload[key])

    if infer_missing_switches and isinstance(payload, dict):
        inferred = {
            "pre_translation_switch": "pre_translation_data",
            "post_translation_switch": "post_translation_data",
            "prompt_dictionary_switch": "prompt_dictionary_data",
            "exclusion_list_switch": "exclusion_list_data",
            "characterization_switch": "characterization_data",
            "world_building_switch": "world_building_content",
            "writing_style_switch": "writing_style_content",
            "translation_example_switch": "translation_example_data",
        }
        for switch_key, data_key in inferred.items():
            if switch_key not in payload and _rule_value_has_content(data_key, normalized.get(data_key)):
                normalized[switch_key] = True

    return normalized


def split_effective_config(config: dict, *, prefer_sdk_request_mode: bool = False) -> tuple[dict, dict, dict]:
    if isinstance(config, dict) and AGENT_MAX_BATCHES_KEY in config:
        validate_agent_max_batches(config[AGENT_MAX_BATCHES_KEY])
    sync_sdk_request_mode_config(config, prefer_sdk_request_mode=prefer_sdk_request_mode)

    settings = {}
    rules = {}
    root_updates = {}
    for key, value in (config or {}).items():
        if key == "_config_revision":
            continue
        if key.startswith("_task_runtime") or key.startswith("_runtime_") or key.startswith("_workflow_"):
            continue
        if key in PROFILE_METADATA_KEYS:
            continue
        if key in RULE_PROFILE_KEYS:
            rules[key] = value
        elif key in ROOT_ONLY_KEYS:
            root_updates[key] = value
        else:
            settings[key] = value
    return settings, rules, root_updates


def load_effective_config(
    *,
    root_config: dict | None = None,
    active_profile_name: str | None = None,
    active_rules_profile_name: str | None = None,
    create_missing: bool = False,
    interface_language: str | None = None,
) -> dict:
    with config_transaction():
        root_config = copy.deepcopy(root_config) if isinstance(root_config, dict) else load_root_config()
        profile_name = sanitize_profile_name(active_profile_name or get_active_profile_name(root_config))
        rules_profile_name = sanitize_profile_name(
            active_rules_profile_name or get_active_rules_profile_name(root_config),
            allow_none=True,
        )

        os.makedirs(PROFILES_PATH, exist_ok=True)
        os.makedirs(RULES_PROFILES_PATH, exist_ok=True)

        base_config = load_master_preset()
        profile_path, profile_name = resolve_profile_path(PROFILES_PATH, profile_name)
        if not os.path.exists(profile_path) and profile_name != "default":
            profile_name = "default"
            root_config["active_profile"] = "default"
            profile_path, _ = resolve_profile_path(PROFILES_PATH, profile_name)

        if not os.path.exists(profile_path):
            if create_missing:
                atomic_write_json(profile_path, base_config)
            profile_config = {}
        else:
            try:
                profile_config = load_json_file(profile_path, {})
            except Exception:
                profile_config = {}

        # Normalize explicit legacy choices before merging the new SDK defaults.
        if "sdk_request_mode" in profile_config or "use_openai_sdk" in profile_config:
            sync_sdk_request_mode_config(
                profile_config,
                prefer_sdk_request_mode="sdk_request_mode" in profile_config,
            )
        effective = deep_merge(base_config, profile_config)
        # Profile provenance is file metadata, not an editable runtime setting.
        effective.pop(PROFILE_ORIGIN_KEY, None)

        if rules_profile_name == "None":
            effective = deep_merge(effective, default_rules_payload())
        else:
            rules_path, rules_profile_name = resolve_profile_path(
                RULES_PROFILES_PATH,
                rules_profile_name,
                allow_none=True,
            )
            if not os.path.exists(rules_path) and rules_profile_name != "default" and not create_missing:
                rules_profile_name = "default"
                rules_path, _ = resolve_profile_path(
                    RULES_PROFILES_PATH,
                    rules_profile_name,
                    allow_none=True,
                )
            if not os.path.exists(rules_path):
                if create_missing:
                    atomic_write_json(rules_path, default_rules_payload())
                rules_config = {}
            else:
                try:
                    rules_config = load_json_file(rules_path, {})
                except Exception:
                    rules_config = {}
            effective = deep_merge(effective, normalize_rules_payload(rules_config))

        for key in ROOT_ONLY_KEYS:
            if key in root_config:
                effective[key] = copy.deepcopy(root_config[key])

        effective["active_profile"] = profile_name
        effective["active_rules_profile"] = rules_profile_name
        from ModuleFolders.Infrastructure.TaskConfig.ConfigRegistry import get_default_value
        for key in ("batch_parallel_enabled", "max_parallel_books", "batch_concurrency_warning_threshold"):
            effective.setdefault(key, get_default_value(key))
        if interface_language and not effective.get("interface_language"):
            effective["interface_language"] = interface_language
        sync_sdk_request_mode_config(
            effective,
            prefer_sdk_request_mode=isinstance(profile_config, dict) and "sdk_request_mode" in profile_config,
        )
        return _ConfigSnapshot(effective)


def save_effective_config(
    config: dict,
    *,
    root_config: dict | None = None,
    active_profile_name: str | None = None,
    active_rules_profile_name: str | None = None,
    write_root: bool = True,
    prefer_sdk_request_mode: bool = False,
) -> dict:
    with config_transaction():
        root = load_root_config(strict=True)
        if isinstance(root_config, _ConfigSnapshot):
            for key in ("active_profile", "active_rules_profile"):
                if root[key] != root_config.baseline[key] and root[key] != root_config[key]:
                    raise ConfigConflictError()
            merged_root = _apply_edits(root, root_config.baseline, root_config)
            root.clear()
            root.update(merged_root)
        elif root_config is not None:
            root.update(root_config)
        root_config = root
        profile_name = sanitize_profile_name(active_profile_name or config.get("active_profile") or get_active_profile_name(root_config))
        rules_profile_name = sanitize_profile_name(
            active_rules_profile_name or config.get("active_rules_profile") or get_active_rules_profile_name(root_config),
            allow_none=True,
        )

        snapshot = config if isinstance(config, _ConfigSnapshot) else None
        if snapshot is not None:
            current = load_effective_config(active_profile_name=profile_name, active_rules_profile_name=rules_profile_name)
            if current["active_profile"] != profile_name or current["active_rules_profile"] != rules_profile_name:
                raise ConfigConflictError()
            config = _apply_edits(current, snapshot.baseline, snapshot)
        settings_updates, rules_updates, root_updates = split_effective_config(
            config,
            prefer_sdk_request_mode=prefer_sdk_request_mode,
        )
        profile_path, profile_name = resolve_profile_path(PROFILES_PATH, profile_name)
        current_profile = load_json_file(profile_path, {}) if os.path.exists(profile_path) else {}
        for key in RULE_PROFILE_KEYS:
            current_profile.pop(key, None)
        for key in ROOT_ONLY_KEYS:
            current_profile.pop(key, None)
        current_profile.update(settings_updates)
        atomic_write_json(profile_path, current_profile)

        if rules_profile_name != "None":
            rules_path, rules_profile_name = resolve_profile_path(
                RULES_PROFILES_PATH,
                rules_profile_name,
                allow_none=True,
            )
            current_rules = load_json_file(rules_path, {}) if os.path.exists(rules_path) else default_rules_payload()
            current_rules = {key: value for key, value in current_rules.items() if key in RULE_PROFILE_KEYS}
            current_rules.update(rules_updates)
            current_rules = normalize_rules_payload(current_rules, infer_missing_switches=False)
            atomic_write_json(rules_path, current_rules)

        for key, value in root_updates.items():
            if key not in ("active_profile", "active_rules_profile") and (
                snapshot is None or snapshot.get(key) != snapshot.baseline.get(key)
            ):
                root_config[key] = value
        for key, selected in (("active_profile", profile_name), ("active_rules_profile", rules_profile_name)):
            if snapshot is None or selected != snapshot.baseline.get(key) or not write_root:
                root_config[key] = selected
        if write_root:
            save_root_config(root_config)
        if snapshot is not None:
            for key in snapshot.keys() | snapshot.baseline.keys():
                if not write_root and key in ROOT_ONLY_KEYS:
                    continue
                if key in snapshot:
                    snapshot.baseline[key] = copy.deepcopy(snapshot[key])
                else:
                    snapshot.baseline.pop(key, None)
        return root_config


@config_transaction()
def patch_effective_config(changes: dict, *, prepare=None, expected_revision=None, merge_nested=False) -> dict:
    current = load_effective_config()
    if expected_revision is not None and expected_revision != config_revision(current):
        raise ConfigConflictError()
    if isinstance(changes, _ConfigSnapshot) and prepare is None:
        if changes != changes.baseline:
            save_effective_config(changes, prefer_sdk_request_mode="sdk_request_mode" in changes)
        return changes
    if prepare is not None:
        changes = prepare(current, changes)
    updated = deep_merge(dict(current), changes) if merge_nested else {**current, **changes}
    if updated != current:
        save_effective_config(updated, prefer_sdk_request_mode="sdk_request_mode" in changes)
    return updated


def save_setting_value(key: str, value) -> None:
    patch_effective_config({key: value})


@config_transaction()
def save_rules_snapshot(config: dict, changes: dict, *, expected_revision: str) -> str:
    """Persist a versioned rule edit without rewriting settings or global selection."""
    if set(changes) - set(RULE_PROFILE_KEYS):
        raise ValueError("Only rules profile fields may be saved")
    profile_name = get_active_profile_name(config)
    rules_profile_name = get_active_rules_profile_name(config)
    if rules_profile_name == "None":
        raise ValueError("No rules profile selected")
    rules_path, _ = resolve_profile_path(RULES_PROFILES_PATH, rules_profile_name)
    if not os.path.isfile(rules_path):
        raise FileNotFoundError("Selected rules profile does not exist")
    current = load_effective_config(active_profile_name=profile_name, active_rules_profile_name=rules_profile_name)
    if expected_revision != config_revision(current):
        raise ConfigConflictError()
    current_rules = load_json_file(rules_path, {})
    if not isinstance(current_rules, dict):
        raise ValueError("Rules profile must contain an object")
    updated = {**current_rules, **copy.deepcopy(changes)}
    if changes:
        # Freeze inferred switches so a content-only edit matches its preview.
        for key in RULE_SWITCH_KEYS:
            if key not in updated:
                updated[key] = bool(current.get(key, False))
    if updated != current_rules:
        atomic_write_json(rules_path, updated)
    return config_revision(current)


@config_transaction()
def save_rule_value(key: str, value) -> None:
    if key not in RULE_PROFILE_KEYS:
        raise KeyError(f"{key} is not a rules profile key")
    root_config = load_root_config()
    rules_profile_name = get_active_rules_profile_name(root_config)
    if rules_profile_name == "None":
        raise ValueError("No active rules profile selected")
    rules_path, _ = resolve_profile_path(RULES_PROFILES_PATH, rules_profile_name, allow_none=True)
    current_rules = load_json_file(rules_path, {}) if os.path.exists(rules_path) else default_rules_payload()
    current_rules[key] = value
    atomic_write_json(rules_path, normalize_rules_payload(current_rules, infer_missing_switches=False))


def list_profile_names(base_dir: str, *, include_none: bool = False) -> list[str]:
    os.makedirs(base_dir, exist_ok=True)
    names = []
    for filename in os.listdir(base_dir):
        if not filename.endswith(".json"):
            continue
        try:
            names.append(sanitize_profile_name(filename[:-5], allow_none=include_none))
        except ValueError:
            continue
    names = sorted(dict.fromkeys(names))
    if include_none:
        return ["None"] + (names or ["default"])
    return names or ["default"]
