"""Versioned prompt files and profile-scoped selection, without changing active profiles."""
import hashlib
import os
from pathlib import Path
import tempfile

from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from ModuleFolders.Service.TaskRuntime.review import load_configuration


CATEGORIES = {"Translate": "translation_prompt_selection", "Polishing": "polishing_prompt_selection", "System": None}
MAX_PROMPT_BYTES = 2_000_000


def _path(category, filename):
    from Tools.APIServer.application import _prompt_path
    if category not in CATEGORIES:
        raise ValueError("Unknown prompt category")
    path = _prompt_path(category, filename)
    if path.suffix.lower() not in {".txt", ".json"}:
        raise ValueError("Use a TXT or JSON prompt file")
    return path


def document(category, filename):
    path = _path(category, filename)
    if path.stat().st_size > MAX_PROMPT_BYTES:
        raise ValueError("Prompt exceeds the size limit")
    data = path.read_bytes()
    return {"filename": path.name, "category": category, "content": data.decode("utf-8-sig"),
            "revision": hashlib.sha256(data).hexdigest(), "readonly": category == "System"}


@profiles.config_transaction()
def save_document(category, filename, content, expected_revision):
    if category == "System":
        raise PermissionError("System prompt files are read-only")
    path = _path(category, filename)
    data = content.encode("utf-8")
    if len(data) > MAX_PROMPT_BYTES:
        raise ValueError("Prompt exceeds the size limit")
    revision = hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else "missing"
    if revision != expected_revision:
        raise profiles.ConfigConflictError()
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=".prompt-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as writer:
            writer.write(data)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return document(category, filename)


@profiles.config_transaction()
def settings(profile):
    config = load_configuration(profile, None)
    return {"profile": config["active_profile"], "revision": profiles.config_revision(config),
            "selections": {category: config[key] if isinstance(config.get(key), dict) else {} for category, key in CATEGORIES.items() if key}}


@profiles.config_transaction()
def apply_prompt(payload):
    key = CATEGORIES.get(payload.category)
    if not key:
        raise ValueError("Only translation and polishing prompts can be selected")
    config = load_configuration(payload.profile, None)
    if profiles.config_revision(config) != payload.expected_revision:
        raise profiles.ConfigConflictError()
    template = document(payload.category, payload.filename)
    if template["revision"] != payload.template_revision:
        raise profiles.ConfigConflictError()
    if not template["content"].strip():
        raise ValueError("An empty prompt cannot be applied")
    path, _ = profiles.resolve_profile_path(profiles.PROFILES_PATH, config["active_profile"])
    saved = profiles.load_json_file(path, {})
    saved[key] = {"last_selected_id": Path(payload.filename).stem, "prompt_content": template["content"]}
    profiles.atomic_write_json(path, saved)
    return settings(config["active_profile"])
