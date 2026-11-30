"""Detached rule timeline projections for the glossary editor."""
from copy import deepcopy
import re

from ModuleFolders.Domain.PromptBuilder.DynamicGlossary import (
    CLEARED_FIELDS_KEY, TIMELINE_TEXT_KEYS, _is_legacy_reference_item, _select_effective_history_entry,
    normalize_volume, select_text_history,
)
from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles


_ENTRY_IDENTITIES = {
    "prompt_dictionary_data": "src",
    "characterization_data": "original_name",
    "exclusion_list_data": "markers",
    "translation_example_data": "src",
    "pre_translation_data": "src",
    "post_translation_data": "src",
}
_VOLUME_LABEL = re.compile(r"(?:\d+\s*[卷册集部]?|第\s*\d+\s*[卷册集部]|(?:vol(?:ume)?|book|v)[\s._-]*\d+)", re.IGNORECASE)
_TIMELINE_METADATA = {"history", "volume", "source", "updated_in", "updated_volume", CLEARED_FIELDS_KEY}
_EDITABLE_FIELDS = {
    "prompt_dictionary_data": {"dst", "info", "type", "category"},
    "characterization_data": {"translated_name", "aliases", "gender", "age", "personality", "speech_style",
                              "pronouns", "speech_quirks", "additional_info"},
    "exclusion_list_data": {"markers", "regex", "info"},
    "translation_example_data": {"dst"},
}


def _explicit_volume(value):
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, float) and not value.is_integer():
        return None
    if isinstance(value, str) and not _VOLUME_LABEL.fullmatch(value.strip()):
        return None
    volume = normalize_volume(value)
    return volume if volume is not None and volume >= 0 else None


def _marked_volumes(item):
    return {volume for key in ("volume", "updated_volume", "updated_in")
            if (volume := _explicit_volume(item.get(key))) is not None}


def _history(item):
    value = item.get("history")
    return [entry for entry in value if isinstance(entry, dict)] if isinstance(value, list) else []


def _normalized_history(history):
    result = []
    for entry in history:
        volume = next((value for key in ("volume", "updated_volume", "updated_in")
                       if (value := _explicit_volume(entry.get(key))) is not None), None)
        if volume is not None:
            result.append({**deepcopy(entry), "volume": volume})
    return result


def _entry_timeline(item, index, identity_key):
    base = deepcopy(item)
    identity = {identity_key: deepcopy(item[identity_key])} if identity_key in item else {}
    history = _history(item)
    volumes = sorted(_marked_volumes(item) | {volume for entry in history for volume in _marked_volumes(entry)})
    normalized = _normalized_history(history)
    base_volume = max(_marked_volumes(item), default=None)
    history_volume = max((volume for entry in history for volume in _marked_volumes(entry)), default=None)
    if base_volume is not None and history_volume is not None and base_volume > history_volume and not _is_legacy_reference_item(item):
        # A newer explicitly dated base is a snapshot only at its own volume.
        normalized.append({**{key: deepcopy(value) for key, value in item.items()
                              if key not in _TIMELINE_METADATA}, "volume": base_volume})
    has_history = any(not _is_legacy_reference_item(entry) for entry in normalized)
    tracked = tuple(sorted({key for entry in normalized for key in entry
                            if key not in _TIMELINE_METADATA and (key != identity_key or key == "markers")}))
    versions = []
    for volume in volumes:
        if has_history:
            selected = _select_effective_history_entry(normalized, volume, identity_key, tracked)
            # Base may already hold later traits; only dated history may fill a past view.
            value = {**deepcopy(identity), **deepcopy(selected or {})}
            if identity_key != "markers":
                value.update(deepcopy(identity))
        else:
            value = deepcopy(base)
            for key in ("history", "updated_in", "updated_volume"):
                value.pop(key, None)
            value["volume"] = volume
        versions.append({"volume": volume, "entry": value})
    return {
        "index": index, "base": base, "identity": identity, "volumes": volumes,
        "versions": versions, "latest": deepcopy(versions[-1]["entry"] if versions else base),
        "latest_volume": volumes[-1] if volumes else None, "legacy_reference": _is_legacy_reference_item(item),
    }


def _text_timeline(content, history):
    history = [entry for entry in history if isinstance(entry, dict)] if isinstance(history, list) else []
    volumes = sorted({volume for entry in history for volume in _marked_volumes(entry)})
    normalized = _normalized_history(history)
    versions = [{"volume": volume, "content": select_text_history(normalized, volume) or ""} for volume in volumes]
    return {"base": content, "volumes": volumes, "versions": versions,
            "latest": versions[-1]["content"] if versions else content,
            "latest_volume": volumes[-1] if volumes else None}


def build_rules_timeline(rules):
    entries = {
        key: [_entry_timeline(item, index, identity) for index, item in enumerate(rules.get(key, [])) if isinstance(item, dict)]
        for key, identity in _ENTRY_IDENTITIES.items()
    }
    texts = {key: _text_timeline(rules.get(key, ""), rules.get(history_key, []))
             for key, history_key in TIMELINE_TEXT_KEYS.items()}
    volumes = sorted({volume for rows in entries.values() for item in rows for volume in item["volumes"]}
                     | {volume for item in texts.values() for volume in item["volumes"]})
    return {"volumes": volumes, "entries": entries, "texts": texts}


@profiles.config_transaction()
def rules_timeline(profile=None, rules_profile=None, rules=None):
    from ModuleFolders.Service.TaskRuntime.review import load_configuration, validate_rules
    config = load_configuration(profile, rules_profile)
    if rules is not None:
        config.update(deepcopy(validate_rules(rules, config)))
    return {**build_rules_timeline(config), "revision": profiles.config_revision(config),
            "profile": config.get("active_profile"), "rules_profile": config.get("active_rules_profile")}


def _volume_changes(data_key, changes, current):
    allowed = _EDITABLE_FIELDS.get(data_key, {"content"})
    identity = _ENTRY_IDENTITIES.get(data_key)
    result = {}
    for key, value in changes.items():
        if key == identity and key != "markers":
            if value != current.get(key):
                raise ValueError("Identity fields cannot be renamed in a volume view")
            continue
        if key not in allowed:
            raise ValueError("Only editable content fields may be changed in a volume view")
        if key in {"aliases", "markers"}:
            valid = isinstance(value, str) or (isinstance(value, list) and all(isinstance(item, str) for item in value))
        else:
            valid = isinstance(value, str)
        if not valid:
            raise ValueError(f"Invalid value type for {key}")
        if value != current.get(key, [] if isinstance(value, list) else ""):
            result[key] = deepcopy(value)
    return result


def _history_record_indices(history, volume):
    return [index for index, item in enumerate(history) if isinstance(item, dict)
            and volume in _marked_volumes(item) and not _is_legacy_reference_item(item)]


def _edit_entry(config, payload):
    from ModuleFolders.Service.TaskRuntime.review import validate_rules
    rows = deepcopy(config.get(payload.data_key, []))
    if payload.index is None or payload.index >= len(rows) or not isinstance(rows[payload.index], dict):
        raise ValueError("Select an existing rule entry")
    item = rows[payload.index]
    identity = _ENTRY_IDENTITIES[payload.data_key]
    projected = _entry_timeline(item, payload.index, identity)
    if payload.volume not in projected["volumes"] or projected["legacy_reference"]:
        raise ValueError("Only explicitly marked non-reference entries can be edited at this volume")
    history = item.get("history") if isinstance(item.get("history"), list) else []
    positions = _history_record_indices(history, payload.volume)
    if not positions and payload.volume not in _marked_volumes(item):
        raise ValueError("Reference history cannot be edited in a volume view")
    current = next(row["entry"] for row in projected["versions"] if row["volume"] == payload.volume)
    changes = _volume_changes(payload.data_key, payload.changes, current)
    if not changes:
        return {}
    validate_rules({payload.data_key: [{**current, **changes}]})
    if not history and len(projected["volumes"]) == 1:
        item.update(changes)
    else:
        if not history:
            history = [{**deepcopy(row["entry"]), "volume": row["volume"]} for row in projected["versions"]]
            item["history"] = history
            positions = _history_record_indices(history, payload.volume)
        if positions:
            target = history[positions[-1]]
        else:
            target = {**deepcopy(current), "volume": payload.volume}
            history.append(target)
            item["history"] = history
        target["volume"] = payload.volume
        target.update(changes)
        cleared = set(target.get(CLEARED_FIELDS_KEY, []))
        for key, value in changes.items():
            if not value:
                cleared.add(key)
            else:
                cleared.discard(key)
        if cleared:
            target[CLEARED_FIELDS_KEY] = sorted(cleared)
        else:
            target.pop(CLEARED_FIELDS_KEY, None)
    return {payload.data_key: rows}


def _edit_text(config, payload):
    if payload.index is not None:
        raise ValueError("Text rules do not have an entry index")
    history_key = TIMELINE_TEXT_KEYS[payload.data_key]
    history = deepcopy(config.get(history_key, []))
    positions = _history_record_indices(history, payload.volume)
    if not positions:
        raise ValueError("Only explicitly marked text history can be edited at this volume")
    current = select_text_history(_normalized_history(history), payload.volume) or ""
    changes = _volume_changes(payload.data_key, payload.changes, {"content": current})
    if not changes:
        return {}
    target = history[positions[-1]]
    target.update(volume=payload.volume, content=changes["content"], mode="snapshot")
    return {history_key: history}


@profiles.config_transaction()
def edit_rule_volume(payload):
    from ModuleFolders.Service.TaskRuntime.review import _inspect_rules, load_configuration
    config = load_configuration(payload.profile, payload.rules_profile)
    if payload.expected_revision != profiles.config_revision(config):
        raise profiles.ConfigConflictError()
    switch = payload.data_key.removesuffix("_data").removesuffix("_content") + "_switch"
    if not config.get("prompt_dictionary_switch") or not config.get(switch) or config.get("active_rules_profile") == "None":
        raise ValueError("Enable the rule category and master switch before editing this volume")
    changes = _edit_text(config, payload) if payload.data_key in TIMELINE_TEXT_KEYS else _edit_entry(config, payload)
    revision = profiles.save_rules_snapshot(config, changes, expected_revision=payload.expected_revision)
    config.update(changes)
    return {**_inspect_rules(config), "revision": revision}
