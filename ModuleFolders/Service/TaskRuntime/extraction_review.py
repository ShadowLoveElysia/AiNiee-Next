"""Replay reviewed analysis batches through the existing merger without flattening volume history."""
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace

from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from .jobs import get_job_manager
from .system_management import _document_revision


IDENTITIES = {"prompt_dictionary_data": "src", "characterization_data": "original_name",
              "exclusion_list_data": "markers", "translation_example_data": "src"}


def rules_revision(name):
    path, _ = profiles.resolve_profile_path(profiles.RULES_PROFILES_PATH, name, allow_none=True)
    return _document_revision(Path(path)) if path else "none"


def _identity(key, entry):
    value = entry.get(IDENTITIES[key], "")
    if isinstance(value, list):
        value = tuple(value)
    if key == "exclusion_list_data":
        return (value, entry.get("regex", ""))
    return (value, entry.get("dst", "")) if key == "translation_example_data" else value


def _selection(payload, result):
    draft = result["review_rules"]
    selected = {}
    if any(key in IDENTITIES and key not in payload.analysis_selection for key in payload.rules):
        raise ValueError("Every reviewed category requires its original row selection")
    for key, indices in payload.analysis_selection.items():
        if key not in IDENTITIES or key not in payload.rules or len(indices) != len(payload.rules[key]) or len(set(indices)) != len(indices):
            raise ValueError("Analysis selection does not match the reviewed rows")
        source = draft.get(key, [])
        if any(index < 0 or index >= len(source) for index in indices):
            raise ValueError("An analysis row no longer exists")
        identity_field = IDENTITIES[key]
        if key != "exclusion_list_data" and any(source[index].get(identity_field) != edited.get(identity_field)
            for index, edited in zip(indices, payload.rules[key])):
            raise ValueError("Original source matching keys cannot be changed in analysis review")
        selected[key] = {_identity(key, source[index]): (source[index], edited)
                         for index, edited in zip(indices, payload.rules[key])}
    return selected


def prepare_analysis_import(payload, config):
    from .review import analyzer_for
    from . import timeline
    try:
        job = get_job_manager().status(payload.analysis_job_id)
    except KeyError as exc:
        raise ValueError("The analysis result has expired; export or import the review draft instead") from exc
    result = job.get("result")
    if job["kind"] != "glossary_analysis" or job["status"] != "completed" or not isinstance(result, dict):
        raise ValueError("Use a completed glossary analysis")
    if payload.mode != "merge":
        raise ValueError("Analysis results must use the reviewed merge workflow")
    if result.get("rules_profile") == config["active_rules_profile"] and result.get("rules_revision") != rules_revision(config["active_rules_profile"]):
        raise profiles.ConfigConflictError()
    selected = _selection(payload, result)
    analyzer = analyzer_for(config)
    summary = {}
    last = {}
    volumes = result.get("volumes", [])
    for position, batch in enumerate(volumes):
        for key, records in selected.items():
            for entry in batch["rules"].get(key, []):
                identity = _identity(key, entry)
                if identity in records:
                    last[(key, identity)] = position
        for key in ("world_building_content", "writing_style_content"):
            if key in payload.rules and batch["rules"].get(key):
                last[(key, None)] = position
    for position, batch in enumerate(volumes):
        incoming = {}
        options = batch.get("incremental_options") or {}
        dated_edits = []
        for key, records in selected.items():
            rows = []
            for entry in batch["rules"].get(key, []):
                identity = _identity(key, entry)
                if identity not in records:
                    continue
                original, edited = records[identity]
                latest = last[(key, identity)] == position
                if latest and (not options.get("enabled") or key in {"translation_example_data", "exclusion_list_data"}):
                    rows.append({**entry, **{field: deepcopy(value) for field, value in edited.items()
                                          if field not in {"history", "volume", "source", "updated_in", "updated_volume"}}})
                else:
                    rows.append(deepcopy(entry))
                    if latest and options.get("enabled"):
                        changes = {field: deepcopy(value) for field, value in edited.items()
                                   if field in timeline._EDITABLE_FIELDS.get(key, set()) and value != original.get(field)}
                        if changes:
                            dated_edits.append((key, identity, changes))
            incoming[key] = rows
        text_edits = []
        for key in ("world_building_content", "writing_style_content"):
            if key not in payload.rules or not batch["rules"].get(key):
                continue
            latest = last[(key, None)] == position
            incoming[key] = payload.rules[key] if latest and not options.get("enabled") else batch["rules"][key]
            if latest and options.get("enabled") and payload.rules[key] != result["review_rules"].get(key):
                text_edits.append((key, payload.rules[key]))
        changes = analyzer._merge_structured_rules_into_config(incoming, merge_options=options)
        for key, value in changes.items():
            summary[key] = summary.get(key, 0) + value
        for key, identity, changes in dated_edits:
            index = next((index for index, entry in enumerate(analyzer.config.get(key, [])) if _identity(key, entry) == identity), None)
            edit = SimpleNamespace(data_key=key, index=index, volume=options.get("source_volume"), changes=changes)
            analyzer.config.update(timeline._edit_entry(analyzer.config, edit))
        for key, content in text_edits:
            edit = SimpleNamespace(data_key=key, index=None, volume=options.get("source_volume"), changes={"content": content})
            analyzer.config.update(timeline._edit_text(analyzer.config, edit))
    return config, analyzer.config, summary
