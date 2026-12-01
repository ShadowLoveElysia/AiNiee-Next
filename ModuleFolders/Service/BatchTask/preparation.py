"""Plan fixed source work with the same readers and filters as single-book execution."""
from __future__ import annotations

import copy
from pathlib import Path


def validate_book_source(book: dict) -> None:
    """Recheck the approved source at execution boundaries, including queued books."""
    if "source_fingerprint" not in book:
        return
    from .preflight import BatchPreflightError, source_fingerprint

    try:
        if source_fingerprint(book["input_path"]) != book["source_fingerprint"]:
            raise ValueError("Input changed")
    except (OSError, ValueError) as exc:
        raise BatchPreflightError("input_changed", "Input changed after preflight; check this book again") from exc


def prepare_work(book: dict, config: dict | None = None, *, project_root: str | None = None,
                 reader=None, plugins=None) -> dict:
    """Read/filter a book without model requests, output writes, or global Profile changes."""
    from ModuleFolders.Infrastructure.Cache.CacheItem import TranslationStatus
    from ModuleFolders.Infrastructure.TaskConfig.TaskConfig import TaskConfig

    task = book.get("task_spec", {})
    phase = "polish" if task.get("task_type") == "polish" else "translate"
    if config is None:
        from ModuleFolders.Infrastructure.TaskConfig.ConfigProfileService import load_effective_config
        from ModuleFolders.Infrastructure.TaskConfig.RuntimeSnapshot import restore_runtime_snapshot

        selected = book.get("phase_profiles", {}).get(phase, {})
        current = load_effective_config(
            active_profile_name=selected.get("profile") or task.get("profile"),
            active_rules_profile_name=selected.get("rules_profile") or task.get("rules_profile"),
            create_missing=False,
        )
        snapshot = book.get("phase_snapshots", {}).get(phase) or book.get("config_snapshot")
        config = restore_runtime_snapshot(current, snapshot) if snapshot else current
    else:
        config = copy.deepcopy(config)
    config.update({"label_input_path": book["input_path"], "label_output_path": book["output_path"],
                   "polishing_output_path": book["output_path"]})
    if task.get("project_type"):
        config["translation_project"] = task["project_type"]
    for source, target in (("source_lang", "source_language"), ("target_lang", "target_language"),
                           ("polish_mode", "polishing_mode_selection")):
        if task.get(source):
            config[target] = task[source]
    settings = TaskConfig()
    settings.load_config_from_dict(config)
    cache_path = Path(book["output_path"]) / "cache" / "AinieeCacheData.json"
    resumed = cache_path.is_file()
    if resumed:
        from ModuleFolders.Infrastructure.Cache.CacheManager import CacheManager

        project = CacheManager.read_from_file(str(cache_path))
    else:
        if reader is None:
            from ModuleFolders.UserInterface.RuntimeBootstrap import ensure_runtime_bootstrap
            from ModuleFolders.Domain.FileReader.FileReader import FileReader

            ensure_runtime_bootstrap(suppress_output=True)
            reader = FileReader()
        project = reader.read_files(config.get("translation_project", "AutoType"), book["input_path"],
                                    config.get("exclude_rule_str", ""))
    if project is None:
        raise ValueError("No readable source items were loaded")
    if plugins is None:
        from ModuleFolders.Base.PluginManager import PluginManager

        plugins = PluginManager()
        root = Path(project_root) if project_root else Path(__file__).resolve().parents[3]
        plugins.load_plugins_from_directory(str(root / "PluginScripts"))
        plugins.update_plugins_enable(config.get("plugin_enables", {}))
    plugins.broadcast_event("text_filter", settings, project)
    if phase == "translate":
        plugins.broadcast_event("preproces_text", settings, project)
    token_mode = bool(settings.tokens_limit_switch)
    total = sum((max(1, item.token_count) if token_mode else 1) for item in project.items_iter()
                if item.translation_status != TranslationStatus.EXCLUDED)
    result = {"work_total": total, "work_unit": "tokens" if token_mode else "lines"}
    if resumed:
        completed = {
            "translate": {TranslationStatus.TRANSLATED, TranslationStatus.POLISHED, TranslationStatus.USER_PROOFREAD, TranslationStatus.AI_PROOFREAD},
            "polish": {TranslationStatus.POLISHED, TranslationStatus.USER_PROOFREAD, TranslationStatus.AI_PROOFREAD},
        }
        result["completed_by_phase"] = {phase: sum((max(1, item.token_count) if token_mode else 1)
            for item in project.items_iter() if item.translation_status in statuses) for phase, statuses in completed.items()}
        statistics = getattr(project, "stats_data", None)
        result["cached_counters"] = {key: max(0, int(getattr(statistics, key, 0)))
                                     for key in ("total_requests", "success_requests", "error_requests", "token")}
    return result
