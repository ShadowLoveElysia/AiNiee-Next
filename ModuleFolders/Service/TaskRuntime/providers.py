"""Versioned provider settings with explicit secret-safe browser projections."""
from copy import deepcopy
from functools import lru_cache
import json
from pathlib import Path
import re
from urllib.parse import urlsplit, urlunsplit
import uuid

from ModuleFolders.Infrastructure.ApiSecurity import contains_redacted_secret
from ModuleFolders.Infrastructure.SensitiveData import contains_sensitive_data, sanitize_sensitive_data
from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from ModuleFolders.Infrastructure.TaskConfig.RuntimeOverrides import normalize_runtime_overrides
from ModuleFolders.Service.TaskRuntime.configuration import update_configuration
from ModuleFolders.Service.TaskRuntime import provider_logos, system_management


PROJECT_ROOT = Path(__file__).resolve().parents[3]
CATALOG_PATH = PROJECT_ROOT / "Resource/platforms/provider_catalog.json"
PRESET_TEMPLATE_PATH = PROJECT_ROOT / "Resource/platforms/preset.json"
_SECRETS = ("api_key", "access_key", "secret_key")
_DISPLAY = ("name", "group", "api_format", "api_url", "model", "icon")
_MODEL_LISTS = {"model_datas", "custom_model_ids"}
_EXTRAS = {"region", "rpm_limit", "tpm_limit", "top_p", "temperature", "presence_penalty", "frequency_penalty",
           "repetition_penalty", "think_switch", "think_depth", "thinking_budget", "structured_output_mode",
           "auto_complete", "extra_body", "max_output_tokens", "enable_prompt_caching"}
_FORMATS = ("OpenAI", "Anthropic", "Google")


def _templates():
    preset_stat = PRESET_TEMPLATE_PATH.stat()
    try:
        catalog_stat = CATALOG_PATH.stat()
        catalog_stamp = (catalog_stat.st_mtime_ns, catalog_stat.st_size)
    except FileNotFoundError:
        catalog_stamp = None
    return _load_templates(str(PRESET_TEMPLATE_PATH), preset_stat.st_mtime_ns, preset_stat.st_size, str(CATALOG_PATH), catalog_stamp)


@lru_cache(maxsize=8)
def _load_templates(preset_path, preset_mtime, preset_size, catalog_path, catalog_stamp):
    with Path(preset_path).open(encoding="utf-8-sig") as source:
        preset = json.load(source)
    templates = {name: deepcopy(value) for name, value in preset.get("platforms", {}).items() if isinstance(value, dict)}
    if catalog_stamp is not None:
        with Path(catalog_path).open(encoding="utf-8-sig") as source:
            additions = json.load(source)
        for item in additions:
            if isinstance(item, dict) and isinstance(item.get("id"), str) and item["id"] not in templates:
                templates[item["id"]] = deepcopy(item)
    return templates


def _masked(value):
    values = value if isinstance(value, list) else re.split(r"[,\r\n]+", str(value or ""))
    keys = [str(item).strip() for item in values if str(item).strip()]
    if not keys:
        return ""
    key = keys[0]
    masked = key[:5] + "*****" + key[-2:] if len(key) >= 10 else "*" * len(key)
    return masked + (f" (+{len(keys) - 1})" if len(keys) > 1 else "")


def _safe_url(value):
    try:
        parts = urlsplit(str(value or ""))
        netloc = parts.netloc.rsplit("@", 1)[-1]
        return urlunsplit((parts.scheme, netloc, parts.path, "", ""))
    except ValueError:
        return ""


def _safe_icon(identifier, value, available=None):
    icon = str(value or "")
    if available is not None:
        return icon if icon in available else "LocalLLM" if identifier == "murasaki" else "custom"
    try:
        provider_logos.logo_path(icon)
        return icon
    except FileNotFoundError:
        return "LocalLLM" if identifier == "murasaki" else "custom"


def _provider_record(identifier, value, selected, available):
    safe = sanitize_sensitive_data({key: value[key] for key in _EXTRAS if key in value})
    return {
        "id": identifier, **{key: str(value.get(key) or "") for key in _DISPLAY},
        "api_url": _safe_url(value.get("api_url")),
        "icon": _safe_icon(identifier, value.get("icon"), available),
        **_model_groups(value),
        "configured": {key: bool(value.get(key)) for key in _SECRETS},
        "masked_credentials": {key: _masked(value.get(key)) for key in _SECRETS},
        "values": safe, "selected_for": [task for task in ("translate", "polish") if selected.get(task) == identifier],
    }


def _model_ids(value, *, strict=False):
    if not isinstance(value, list) or strict and len(value) > 1000:
        if strict:
            raise ValueError("Model IDs must be a list with at most 1000 entries")
        return []
    result = []
    seen = set()
    for item in value:
        if not isinstance(item, str) or not item.strip() or len(item.strip()) > 256:
            if strict:
                raise ValueError("Each model ID must contain 1 to 256 characters")
            continue
        item = item.strip()
        if item in seen:
            if strict:
                raise ValueError("Model IDs must not contain duplicates")
            continue
        seen.add(item)
        result.append(item)
        if not strict and len(result) == 1000:
            break
    return result


def _model_groups(value):
    available = _model_ids(value.get("model_datas", []))
    custom = _model_ids(value.get("custom_model_ids", []))
    available_ids = set(available)
    custom = [identifier for identifier in custom if identifier not in available_ids]
    current = str(value.get("model") or "").strip()
    if current and current not in available_ids and current not in custom:
        custom.append(current)
    return {"available_models": available, "custom_models": custom}


def _custom_provider(identifier, value):
    return identifier.startswith("custom_platform_") or value.get("group") == "custom"


def _provider_order(config, templates):
    known = {identifier: item for identifier, item in config.get("platforms", {}).items() if isinstance(item, dict)}
    known.update({identifier: item for identifier, item in templates.items()
                  if identifier not in known and item.get("api_format") in _FORMATS})
    stored = config.get("provider_order", [])
    ordered = list(dict.fromkeys([identifier for identifier in stored if isinstance(identifier, str) and identifier in known]
                                 + list(known))) if isinstance(stored, list) else list(known)
    return ([identifier for identifier in ordered if _custom_provider(identifier, known[identifier])]
            + [identifier for identifier in ordered if not _custom_provider(identifier, known[identifier])])


def providers_document():
    with profiles.config_transaction():
        config = profiles.load_effective_config(create_missing=False)
        revision = profiles.config_revision(config)
    selected = config.get("api_settings", {})
    templates = _templates()
    icons = provider_logos.logo_catalog()
    available = {icon["id"] for icon in icons}
    catalog = [{"id": name, **{key: str(value.get(key) or "") for key in _DISPLAY}, "api_url": _safe_url(value.get("api_url")),
                "icon": _safe_icon(name, value.get("icon"), available), **_model_groups(value)}
               for name, value in templates.items() if value.get("api_format") in _FORMATS]
    return {"providers": [_provider_record(name, value, selected, available) for name, value in config.get("platforms", {}).items() if isinstance(value, dict)],
            "revision": revision, "profile": config["active_profile"], "catalog": catalog,
            "icons": icons, "formats": list(_FORMATS), "order": _provider_order(config, templates)}


def _validate_values(values, current):
    if set(values) - (set(_DISPLAY) - {"group"}) - set(_SECRETS) - _EXTRAS - _MODEL_LISTS:
        raise ValueError("Unsupported provider setting")
    if contains_redacted_secret(values):
        raise ValueError("A redacted placeholder is not a usable credential")
    result = deepcopy(values)
    for key, value in result.items():
        if key in _MODEL_LISTS:
            result[key] = _model_ids(value, strict=True)
        elif key in set(_DISPLAY) | set(_SECRETS) | {"region"}:
            if not isinstance(value, str) or len(value) > (200_000 if key in _SECRETS else 4096):
                raise ValueError(f"Invalid value type or length for {key}")
        elif key in {"think_switch", "auto_complete", "enable_prompt_caching"}:
            if type(value) is not bool:
                raise ValueError(f"{key} must be boolean")
        elif key in {"rpm_limit", "tpm_limit", "thinking_budget", "max_output_tokens", "structured_output_mode"}:
            if type(value) is not int or value < 0:
                raise ValueError(f"{key} must be a nonnegative integer")
        elif key == "extra_body":
            if not isinstance(value, dict) or contains_sensitive_data(value):
                raise ValueError("Request options must be an object without credential fields")
        elif key == "think_depth":
            normalize_runtime_overrides({key: value})
        else:
            if type(value) not in {int, float} or not -2 <= value <= (10 if key == "repetition_penalty" else 2):
                raise ValueError(f"Invalid numeric value for {key}")
    if "name" in result and not 1 <= len(result["name"].strip()) <= 100:
        raise ValueError("Provider name must contain 1 to 100 characters")
    if "api_format" in result:
        allowed = _FORMATS if current.get("tag", "").startswith("custom_platform_") else (current.get("api_format"),)
        if result["api_format"] not in allowed:
            raise ValueError("This provider does not support the selected protocol")
    if result.get("api_url"):
        parts = urlsplit(result["api_url"])
        if parts.scheme not in {"http", "https"} or not parts.hostname or parts.username or parts.password or parts.query or parts.fragment:
            raise ValueError("Use an HTTP(S) API URL without embedded credentials or query parameters")
    if "api_key" in result and ("\n" in result["api_key"] or "\r" in result["api_key"]):
        from ModuleFolders.UserInterface.APIManager import parse_api_keys_from_text, serialize_api_keys_for_config
        result["api_key"] = serialize_api_keys_for_config(parse_api_keys_from_text(result["api_key"]))
    if "icon" in result:
        provider_logos.logo_path(result["icon"])
    runtime = {key: result[key] for key in ("temperature", "top_p", "structured_output_mode", "max_output_tokens") if key in result}
    normalize_runtime_overrides(runtime)
    return result


def _current(expected_revision):
    config = profiles.load_effective_config(create_missing=False)
    if profiles.config_revision(config) != expected_revision:
        raise profiles.ConfigConflictError()
    return config


@profiles.config_transaction()
def update_provider(identifier, values, revision, caller):
    config = _current(revision)
    current = config.get("platforms", {}).get(identifier)
    if not isinstance(current, dict):
        raise FileNotFoundError("Provider does not exist")
    edited = _validate_values(values, current)
    changes = {"platforms": {identifier: edited}, "_config_revision": revision}
    if "extra_body" in edited:
        # The provider editor replaces this JSON object; ordinary config patches still merge.
        changes.update(active_profile=config["active_profile"], active_rules_profile=config["active_rules_profile"],
                       platforms={**deepcopy(config["platforms"]), identifier: {**deepcopy(current), **edited}})
    if config.get("target_platform") == identifier or config.get("api_settings", {}).get("translate") == identifier:
        for source, target in (("model", "model"), ("api_url", "base_url"), ("api_key", "api_key")):
            if source in edited:
                changes[target] = edited[source]
    update_configuration(changes, caller)
    return providers_document()


def _new_provider(config, name, value, revision, caller):
    name = name.strip()
    if not name or len(name) > 100:
        raise ValueError("Provider name must contain 1 to 100 characters")
    if any(str(item.get("name", "")).strip().casefold() == name.casefold()
           for item in config.get("platforms", {}).values() if isinstance(item, dict)):
        raise ValueError("A provider with this name already exists")
    identifier = f"custom_platform_{uuid.uuid4().hex}"
    value = deepcopy(value)
    value.update(tag=identifier, name=name, group="custom")
    value.setdefault("icon", "custom")
    update_configuration({"platforms": {identifier: value}, "_config_revision": revision}, caller)
    return providers_document()


@profiles.config_transaction()
def create_provider(name, template_id, revision, caller):
    config = _current(revision)
    templates = _templates()
    template = templates.get(template_id or "custom", {})
    if template_id and template_id not in templates:
        raise FileNotFoundError("Provider template does not exist")
    if template.get("api_format", "OpenAI") not in _FORMATS:
        raise ValueError("This template cannot be cloned into a custom provider")
    value = sanitize_sensitive_data({key: deepcopy(item) for key, item in template.items() if key in set(_DISPLAY) | _EXTRAS | {"model_datas", "key_in_settings"}})
    value["api_format"] = template.get("api_format", "OpenAI")
    value.update({key: "" for key in _SECRETS})
    return _new_provider(config, name, value, revision, caller)


@profiles.config_transaction()
def duplicate_provider(identifier, name, revision, caller):
    config = _current(revision)
    source = config.get("platforms", {}).get(identifier)
    if not isinstance(source, dict):
        raise FileNotFoundError("Provider does not exist")
    if not _custom_provider(identifier, source) or source.get("api_format") not in _FORMATS:
        raise ValueError("Only custom providers can be duplicated")
    return _new_provider(config, name, source, revision, caller)


@profiles.config_transaction()
def order_providers(ids, revision, caller):
    config = _current(revision)
    current = _provider_order(config, _templates())
    if len(ids) != len(set(ids)) or any(identifier not in current for identifier in ids):
        raise ValueError("Provider order contains unknown or duplicate identifiers")
    config["provider_order"] = ids + [identifier for identifier in current if identifier not in ids]
    ordered = _provider_order(config, _templates())
    update_configuration({"provider_order": ordered, "_config_revision": revision}, caller)
    return providers_document()


@profiles.config_transaction()
def select_provider(identifier, task, revision, caller):
    _current(revision)
    system_management.select_platform(identifier, task, None, revision, caller)
    return providers_document()
