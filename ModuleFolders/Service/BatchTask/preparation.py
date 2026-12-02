"""Plan fixed source work with the same readers and filters as single-book execution."""
from __future__ import annotations

import copy
from pathlib import Path

from ModuleFolders.Infrastructure.TaskConfig.ConfigRegistry import get_default_value


def source_settings(config: dict, project_type: str | None) -> dict:
    values = {key: config.get(key, get_default_value(key)) for key in (
        "translation_project", "enable_calibre_middleware", "calibre_middleware_exts", "xlsx_middleware_exts",
    )}
    values["translation_project"] = project_type or values["translation_project"]
    values["exclude_rule_str"] = config.get("exclude_rule_str", "")
    return values


def load_book_config(book: dict, phase: str) -> dict:
    from ModuleFolders.Infrastructure.TaskConfig.ConfigProfileService import load_effective_config
    from ModuleFolders.Infrastructure.TaskConfig.RuntimeSnapshot import restore_runtime_snapshot

    task = book["task_spec"]
    selected = book.get("phase_profiles", {}).get(phase, {})
    current = load_effective_config(active_profile_name=selected.get("profile") or task.get("profile"),
        active_rules_profile_name=selected.get("rules_profile") or task.get("rules_profile"), create_missing=False)
    snapshot = book.get("phase_snapshots", {}).get(phase) or book.get("config_snapshot")
    config = restore_runtime_snapshot(current, snapshot) if snapshot else current
    config.update(book.get("phase_source_settings", {}).get(phase) or source_settings(config, task.get("project_type")))
    return config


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
    """Read/filter a book, staging any format conversion in its own output directory."""
    from ModuleFolders.Infrastructure.Cache.CacheItem import TranslationStatus
    from ModuleFolders.Infrastructure.TaskConfig.TaskConfig import TaskConfig
    from ModuleFolders.Service.TaskRuntime.source_conversion import SourceConversionError, prepare_source

    task = book.get("task_spec", {})
    phase = "polish" if task.get("task_type") == "polish" else "translate"
    if config is None:
        config = load_book_config(book, phase)
    else:
        config = copy.deepcopy(config)
        config.update(source_settings(config, task.get("project_type")))
        for source, target in (("source_lang", "source_language"), ("target_lang", "target_language"),
                               ("polish_mode", "polishing_mode_selection")):
            if task.get(source):
                config[target] = task[source]
    config.update({"label_input_path": book["input_path"], "label_output_path": book["output_path"],
                   "polishing_output_path": book["output_path"]})
    root = Path(project_root) if project_root else Path(__file__).resolve().parents[3]
    settings = TaskConfig()
    settings.load_config_from_dict(config)
    cache_path = Path(book["output_path"]) / "cache" / "AinieeCacheData.json"
    resumed = cache_path.is_file()
    if resumed:
        from ModuleFolders.Infrastructure.Cache.CacheManager import CacheManager

        project = CacheManager.read_from_file(str(cache_path))
    else:
        validate_book_source(book)
        input_path, conversion = prepare_source(book["input_path"], book["output_path"], config, project_root=str(root),
                                                language=config.get("interface_language", "en"))
        if conversion:
            validate_book_source(book)
        if reader is None:
            from ModuleFolders.UserInterface.RuntimeBootstrap import ensure_runtime_bootstrap
            from ModuleFolders.Domain.FileReader.FileReader import FileReader

            ensure_runtime_bootstrap(suppress_output=True)
            reader = FileReader()
        project = reader.read_files(config["translation_project"], input_path, config["exclude_rule_str"])
    if project is None:
        raise SourceConversionError("No readable source items were loaded")
    if plugins is None:
        from ModuleFolders.Base.PluginManager import PluginManager

        plugins = PluginManager()
        plugins.load_plugins_from_directory(str(root / "PluginScripts"))
        plugins.update_plugins_enable(config.get("plugin_enables", {}))
    plugins.broadcast_event("text_filter", settings, project)
    if phase == "translate":
        plugins.broadcast_event("preproces_text", settings, project)
    token_mode = bool(settings.tokens_limit_switch)
    total = sum((max(1, item.token_count) if token_mode else 1) for item in project.items_iter()
                if item.translation_status != TranslationStatus.EXCLUDED)
    if not total:
        raise SourceConversionError("No eligible source items remain after filtering")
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
