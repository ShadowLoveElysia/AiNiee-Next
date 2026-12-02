"""Freeze source identity, effective rules and explicit per-run batch decisions."""
from __future__ import annotations

import copy
import hashlib
import json
import os
from pathlib import Path
from typing import Callable, Mapping
import uuid

from ModuleFolders.Domain.PromptBuilder.DynamicGlossary import normalize_volume, rules_for_volume
from ModuleFolders.Infrastructure.BatchContract import (
    BatchContractError, BatchSpec, allocate_concurrency, normalize_decisions, positive_integer,
)
from ModuleFolders.Infrastructure.TaskConfig.ConfigRegistry import get_default_value
from ModuleFolders.Infrastructure.TaskConfig.RuntimeOverrides import apply_runtime_overrides, task_runtime_overrides
from ModuleFolders.Infrastructure.TaskConfig.RuntimeSnapshot import capture_runtime_snapshot, restore_runtime_snapshot
from ModuleFolders.Infrastructure.TaskContract import ALL_IN_ONE, POLISH, TaskSpec
from ModuleFolders.Service.TaskRuntime.source_conversion import conversion_format
from .preparation import source_settings


class BatchPreflightError(ValueError):
    def __init__(self, code: str, message: str, report: dict | None = None):
        super().__init__(message)
        self.code = code
        self.report = report


def _digest(value) -> str:
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def validate_approval_integrity(approved: Mapping) -> dict:
    """Verify a stored declaration without reading inputs, profiles or credentials."""
    if not isinstance(approved, Mapping) or approved.get("version") != 1:
        raise BatchPreflightError("invalid_batch", "Unsupported approved batch version")
    result = copy.deepcopy(dict(approved))
    digest = result.pop("approval_digest", None)
    if not digest or digest != _digest(result):
        raise BatchPreflightError("preflight_changed", "The approved batch was edited; run preflight again")
    result["approval_digest"] = digest
    return result


def source_fingerprint(path: str) -> dict:
    """Hash bytes and metadata without interpreting or exposing source text."""
    root = Path(path).resolve(strict=True)
    files = sorted(root.rglob("*")) if root.is_dir() else [root]
    entries = []
    for file in files:
        if file.is_symlink():
            raise ValueError("Symbolic links are not supported in a batch input")
        if not file.is_file():
            continue
        before = file.stat()
        checksum = hashlib.sha256()
        with file.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                checksum.update(chunk)
        after = file.stat()
        if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
            raise ValueError("Input changed while it was being checked")
        entries.append({"path": file.relative_to(root).as_posix() if root.is_dir() else file.name,
                        "size": after.st_size, "mtime_ns": after.st_mtime_ns, "sha256": checksum.hexdigest()})
    if not entries:
        raise ValueError("Input contains no readable files")
    size = sum(entry["size"] for entry in entries)
    if not size:
        raise ValueError("Input contains only empty files")
    return {"path": str(root), "kind": "directory" if root.is_dir() else "file", "digest": _digest(entries),
            "file_count": len(entries), "size": size}


def _default_config(spec: TaskSpec) -> dict:
    from ModuleFolders.Infrastructure.TaskConfig.ConfigProfileService import load_effective_config
    return load_effective_config(active_profile_name=spec.profile, active_rules_profile_name=spec.rules_profile,
                                 create_missing=False)


def _phase_configs(spec: TaskSpec, config: dict, load_config: Callable[[TaskSpec], dict]) -> dict[str, dict]:
    phases = ("translate", "polish") if spec.task_type == ALL_IN_ONE else ("polish",) if spec.task_type == POLISH else ("translate",)
    common = task_runtime_overrides(spec.to_mapping())
    result = {}
    for phase in phases:
        selected = copy.deepcopy(config)
        matching_steps = [step for step in spec.workflow_steps if step.get("type") in {phase, ALL_IN_ONE} and step.get("enabled", True)]
        for step in matching_steps:
            if step.get("profile") or step.get("rules_profile"):
                from dataclasses import replace
                selected = copy.deepcopy(load_config(replace(spec, profile=step.get("profile") or spec.profile,
                    rules_profile=step.get("rules_profile") or spec.rules_profile)))
        selected = apply_runtime_overrides(selected, common, phase)
        for field, key in (("source_lang", "source_language"), ("target_lang", "target_language")):
            if getattr(spec, field) is not None:
                selected[key] = getattr(spec, field)
        if spec.api_url:
            selected["base_url"] = spec.api_url
        if spec.api_key:
            selected["api_key"] = spec.api_key
        if spec.polish_mode is not None:
            selected["polishing_mode_selection"] = spec.polish_mode
        for step in matching_steps:
            selected = apply_runtime_overrides(selected, task_runtime_overrides(step), phase)
            for field, key in (("source_lang", "source_language"), ("target_lang", "target_language")):
                if step.get(field) is not None:
                    selected[key] = step[field]
            if step.get("api_url"):
                selected["base_url"] = step["api_url"]
            if step.get("polish_mode") is not None:
                from ModuleFolders.Infrastructure.TaskConfig.PolishingMode import normalize_polishing_mode
                selected["polishing_mode_selection"] = normalize_polishing_mode(step["polish_mode"])
        for step_id, settings in spec.step_overrides.items():
            if step_id in {phase, "all_in_one", "all_in_one-1", f"all_in_one-1.{phase}"} or step_id.startswith(phase + "-") or any(
                step_id in {step.get("id"), f"{step.get('id')}.{phase}"} for step in matching_steps):
                selected = apply_runtime_overrides(selected, settings.get("runtime_overrides") or {}, phase)
        result[phase] = selected
    return result


def _concurrency(config: dict, phase: str) -> int:
    configured = config.get("user_thread_counts", 0)
    if isinstance(configured, bool) or not isinstance(configured, int) or configured < 0:
        raise BatchContractError("Configured API concurrency must be a nonnegative integer")
    if configured:
        return configured
    from ModuleFolders.Infrastructure.TaskConfig.TaskConfig import DEFAULT_LOCAL_THREAD_COUNT, TaskConfig
    interface = config.get("api_settings", {}).get(phase)
    settings = config.get("platforms", {}).get(interface, {})
    if interface in {"sakura", "LocalLLM", "murasaki"}:
        # Use the same local auto default without making a network call during preflight.
        # The explicit per-run override freezes this resolved value for every worker.
        return DEFAULT_LOCAL_THREAD_COUNT
    key_count = len([key for key in str(config.get("api_key") or settings.get("api_key") or "").split(",") if key.strip()]) or 1
    rpm = settings.get("rpm_limit", 4096) * key_count
    return TaskConfig.calculate_thread_count(None, rpm)


def _terminology(config: dict) -> dict:
    from ModuleFolders.Infrastructure.TaskConfig.ConfigProfileService import RULES_PROFILES_PATH, resolve_profile_path
    name = str(config.get("active_rules_profile") or "None")
    path = resolve_profile_path(RULES_PROFILES_PATH, name, allow_none=True)[0] if name != "None" else ""
    entries = config.get("prompt_dictionary_data") or []
    timeline = []
    for key, switch in (("prompt_dictionary_data", "prompt_dictionary_switch"),
                        ("characterization_data", "characterization_switch"),
                        ("translation_example_data", "translation_example_switch")):
        if not config.get(switch):
            continue
        for entry in config.get(key) or []:
            if not isinstance(entry, dict) or entry.get("_glossary_origin") == "legacy_translation" or entry.get("_mapping_status") == "seed":
                continue
            history = entry.get("history") if isinstance(entry.get("history"), list) else []
            volumes = [normalize_volume(item.get("volume")) for item in history if isinstance(item, dict)]
            volumes.append(normalize_volume(entry.get("volume")))
            volumes = [volume for volume in volumes if volume is not None and volume > 0]
            if not volumes:
                continue
            materialized = rules_for_volume({key: [entry]}, max(volumes)).get(key, [])
            content_keys = ("dst", "info") if key == "prompt_dictionary_data" else ("translated_name", "additional_info") if key == "characterization_data" else ("dst",)
            if any(any(str(item.get(field) or "").strip() for field in content_keys) for item in materialized):
                timeline.append(entry)
    for key, switch in (("world_building_history", "world_building_switch"), ("writing_style_history", "writing_style_switch")):
        if config.get(switch):
            timeline.extend(entry for entry in config.get(key) or [] if isinstance(entry, dict)
                            and normalize_volume(entry.get("volume")) is not None and str(entry.get("content") or "").strip())
    enabled = bool(config.get("prompt_dictionary_switch"))
    incremental_enabled = bool(config.get("dynamic_glossary_switch"))
    available = enabled and incremental_enabled and bool(timeline)
    return {"name": name, "path": str(path or ""), "enabled": enabled,
            "incremental_enabled": incremental_enabled, "incremental_available": available,
            "incremental_used": False, "entry_count": len(entries), "incremental_entry_count": len(timeline)}


class BatchPreflightService:
    def __init__(self, project_root: str | Path | None = None, load_config: Callable[[TaskSpec], dict] | None = None,
                 *, reuse_resume_decisions: bool = False):
        self.project_root = Path(project_root or Path(__file__).resolve().parents[3]).absolute()
        self.load_config = load_config or _default_config
        self.reuse_resume_decisions = reuse_resume_decisions

    def _prepare(self, payload: Mapping | BatchSpec) -> tuple[dict, list[dict], dict]:
        spec = payload if isinstance(payload, BatchSpec) else BatchSpec.from_mapping(payload)
        config = copy.deepcopy(self.load_config(spec.task))
        phases = _phase_configs(spec.task, config, self.load_config)
        from ModuleFolders.Service.TaskRuntime.preflight import _prompt_selected
        missing_prompts, configuration_errors = [], []
        for phase, effective in phases.items():
            key, builtins = ("translation_prompt_selection", {100, 200, 300}) if phase == "translate" else ("polishing_prompt_selection", {10001})
            if not _prompt_selected(effective.get(key), builtins):
                missing_prompts.append(phase)
                configuration_errors.append({"code": "missing_prompt", "message": f"Select a valid {phase} prompt before starting"})
            interface = effective.get("api_settings", {}).get(phase)
            if not interface or interface not in effective.get("platforms", {}):
                configuration_errors.append({"code": "missing_interface", "message": f"Select a configured {phase} API interface before starting"})
        decisions = normalize_decisions(spec.decisions)
        configured_limit = positive_integer(spec.max_parallel_books if spec.max_parallel_books is not None else
            config.get("max_parallel_books", get_default_value("max_parallel_books")), "max_parallel_books")
        threshold = positive_integer(config.get("batch_concurrency_warning_threshold",
            get_default_value("batch_concurrency_warning_threshold")), "batch_concurrency_warning_threshold")
        configured_budgets = {phase: _concurrency(value, phase) for phase, value in phases.items()}
        budgets = {**configured_budgets, **spec.concurrency_budget}
        phase_tables = {phase: _terminology(value) for phase, value in phases.items()}
        for table in phase_tables.values():
            table["incremental_used"] = table["incremental_available"] and decisions.get("incremental_policy") not in {"skip", "continue"}
        terminology = copy.deepcopy(phase_tables.get("translate", phase_tables.get("polish")))
        terminology["phase_tables"] = phase_tables
        terminology["incremental_available"] = all(table["incremental_available"] for table in phase_tables.values())
        using_incremental = any(table["incremental_used"] for table in phase_tables.values())
        terminology["incremental_used"] = using_incremental
        phase_sources = {phase: source_settings(effective, spec.task.project_type) for phase, effective in phases.items()}
        books = self._books(spec, config, phase_sources)
        count = sum(book["valid"] for book in books)
        limit = min(count, count if decisions.get("book_policy") == "match" else configured_limit)
        auto = decisions.get("risk_policy") == "auto" or bool(spec.concurrency_budget)
        allocations = {phase: allocate_concurrency(budget, count) if auto and count else [budget] * count
                       for phase, budget in budgets.items()}
        prepared = []
        valid_index = 0
        for index, book in enumerate(books):
            concurrency = {phase: allocation[valid_index] if book["valid"] else 0 for phase, allocation in allocations.items()}
            valid_index += bool(book["valid"])
            book["phase_concurrency"] = concurrency
            phase_snapshots = {}
            for phase, phase_config in phases.items():
                effective = copy.deepcopy(phase_config)
                phase_incremental = phase_tables[phase]["incremental_used"]
                if phase_incremental and book["volume"]:
                    effective.update(rules_for_volume(effective, book["volume"]))
                effective.update({"dynamic_glossary_switch": bool(phase_incremental),
                                  "dynamic_glossary_volume": book["volume"] if phase_incremental else None,
                                  "dynamic_glossary_volume_map": {}, "user_thread_counts": concurrency[phase]})
                phase_snapshots[phase] = capture_runtime_snapshot(effective)
            task_payload = spec.task.to_mapping()
            task_payload.update({"input_path": book["input_path"], "output_path": book["output_path"],
                                 "threads": None, "runtime_overrides": {**spec.task.runtime_overrides,
                                 "user_thread_counts": concurrency.get("translate", concurrency.get("polish")),
                                 "dynamic_glossary_switch": bool(using_incremental),
                                 "dynamic_glossary_volume_map": {}}})
            if using_incremental and book["volume"]:
                task_payload["runtime_overrides"]["dynamic_glossary_volume"] = book["volume"]
            else:
                task_payload["runtime_overrides"].pop("dynamic_glossary_volume", None)
            prepared.append({**book, "task_spec": task_payload, "config_snapshot": phase_snapshots.get("translate", phase_snapshots.get("polish")),
                             "phase_snapshots": phase_snapshots,
                             "phase_source_settings": phase_sources,
                             "phase_profiles": {phase: {"profile": value.get("active_profile") or spec.task.profile,
                                                         "rules_profile": value.get("active_rules_profile") or spec.task.rules_profile}
                                                for phase, value in phases.items()}})
        resumed = None
        if spec.task.resume:
            from .manifest import resume_declaration
            resumed = resume_declaration(prepared)
        reuse_decisions = resumed is not None and self.reuse_resume_decisions
        same_allocation = reuse_decisions and limit == resumed["book_limit"] and all(
            book["phase_concurrency"] == previous["phase_concurrency"]
            for book, previous in zip(prepared, resumed["books"], strict=True)
        )
        totals = {phase: sum(sorted((book["phase_concurrency"][phase] for book in books if book["valid"]), reverse=True)[:limit])
                  for phase in phases}
        total = max(totals.values(), default=0)
        required, risks = [], list(configuration_errors)
        if count > configured_limit and "book_policy" not in decisions and not same_allocation:
            required.append("book_policy")
        if total > threshold:
            risks.append({"code": "high_concurrency", "message": f"Configured API concurrency {total} exceeds {threshold}"})
            if not (same_allocation or decisions.get("risk_policy") == "accept" or auto and decisions.get("risk_confirmed")):
                required.append("risk_policy")
        if not terminology["incremental_available"]:
            risks.append({"code": "incremental_glossary_recommended", "message": "Strongly recommend an incremental glossary to keep terminology, names and expressions consistent."})
            if not reuse_decisions and decisions.get("incremental_policy") not in {"skip", "continue"}:
                required.append("incremental_policy")
        if using_incremental and any(book["volume"] is None for book in books if book["valid"]):
            required.append("volumes")
        exceeded = auto and any(sum(allocations[phase]) > budget for phase, budget in budgets.items())
        if exceeded:
            risks.append({"code": "minimum_concurrency_exceeds_budget", "message": "At least one request per book exceeds the original budget."})
        cancelled = decisions.get("risk_policy") == "cancel"
        identity = {"request": spec.to_mapping(), "books": prepared, "phase_configs": {phase: capture_runtime_snapshot(value) for phase, value in phases.items()},
                    "configured_book_limit": configured_limit, "book_limit": limit, "threshold": threshold}
        identity["request"]["decisions"] = {"book_policy": decisions.get("book_policy"), "allocation": "auto" if auto else "configured",
                                                "incremental_used": using_incremental}
        version = _digest(identity)
        report = {"version": version, "preflight_version": version, "task_type": spec.task.task_type,
                  "book_count": count, "configured_book_limit": configured_limit, "book_limit": limit,
                  "warning_threshold": threshold, "phase_budgets": budgets, "configured_phase_budgets": configured_budgets, "phase_totals": totals,
                  "total_concurrency": total, "allocation_mode": "auto" if auto else "configured", "budget_exceeded": exceeded,
                  "books": [{key: value for key, value in book.items() if key != "source_fingerprint"} for book in books],
                  "terminology": terminology, "risks": risks, "required_decisions": required,
                  "ready": bool(count) and all(book["valid"] for book in books) and not required and not cancelled and not configuration_errors,
                  "missing_prompts": missing_prompts, "configuration_errors": configuration_errors,
                  "cancelled": cancelled, "decisions": decisions}
        if resumed:
            report["resume_batch_id"] = resumed["batch_id"]
        return report, prepared, capture_runtime_snapshot(config)

    def _books(self, spec: BatchSpec, config: dict, phase_sources: dict[str, dict]) -> list[dict]:
        from ModuleFolders.Domain.FileReader.FileReader import FileReader
        from ModuleFolders.Service.TaskRuntime.glossary_inputs import predict_volume
        from ModuleFolders.Infrastructure.Automation.WatchManager import parse_series_volume
        result, seen = [], set()
        reader = FileReader()
        settings = phase_sources.get("translate", phase_sources.get("polish"))
        output_root = spec.task.output_path or config.get("polishing_output_path" if spec.task.task_type == POLISH else "label_output_path") or self.project_root / "output"
        output_root = Path(output_root).expanduser()
        if not output_root.is_absolute():
            output_root = self.project_root / output_root
        for item in spec.inputs:
            path = Path(item.input_path).expanduser()
            if not path.is_absolute():
                path = self.project_root / path
            canonical = os.path.normcase(str(path.resolve()))
            if canonical in seen:
                continue
            seen.add(canonical)
            errors, fingerprint = [], None
            child_id = f"book-{len(result) + 1:04d}-{hashlib.sha256(canonical.encode()).hexdigest()[:10]}"
            output_path = output_root / child_id
            try:
                fingerprint = source_fingerprint(str(path))
                path = Path(fingerprint["path"])
                if not (spec.task.resume and (output_path / "cache" / "AinieeCacheData.json").is_file()):
                    converted = conversion_format(path, settings)
                    if not reader.has_readable_input(settings["translation_project"], path, settings["exclude_rule_str"], converted_format=converted):
                        errors.append("No nonempty source file matches the selected project type and exclusion rules")
            except (OSError, ValueError):
                errors.append("Input is missing, unreadable, empty, or changed during checking")
            parsed = parse_series_volume(path.name)
            predicted = predict_volume(path.name)
            result.append({"child_id": child_id, "input_path": str(path), "name": path.name,
                           "output_path": str(output_path), "volume": item.volume if item.volume_provided else predicted,
                           "predicted_volume": predicted, "series": item.series or parsed.get("series_key", ""),
                           "valid": not errors, "errors": errors, "source_fingerprint": fingerprint})
        return result

    def preview(self, payload: Mapping | BatchSpec) -> dict:
        try:
            return self._prepare(payload)[0]
        except (BatchContractError, ValueError, TypeError, OSError) as exc:
            if isinstance(exc, BatchPreflightError):
                raise
            raise BatchPreflightError("invalid_batch", str(exc)) from exc

    def confirm(self, payload: Mapping | BatchSpec, preflight_version: str, decisions: Mapping | None = None) -> dict:
        raw = payload.to_mapping(include_api_key=True) if isinstance(payload, BatchSpec) else copy.deepcopy(dict(payload))
        if decisions is not None:
            raw["decisions"] = dict(decisions)
        report, books, snapshot = self._prepare(raw)
        if report["cancelled"]:
            raise BatchPreflightError("batch_cancelled", "Batch check was cancelled", report)
        if not preflight_version or report["version"] != preflight_version:
            raise BatchPreflightError("preflight_changed", "Inputs, settings or decisions changed; check the batch again", report)
        if not report["ready"] or not report["decisions"].get("confirmed"):
            raise BatchPreflightError("confirmation_required", "Complete the required batch decisions and final confirmation", report)
        batch_id = report.get("resume_batch_id") or str(uuid.uuid4())
        for book in books:
            if not report.get("resume_batch_id"):
                book["output_path"] = str(Path(book["output_path"]).parent / f"batch-{batch_id}" / book["child_id"])
            book["task_spec"]["output_path"] = book["output_path"]
            book["cache_path"] = str(Path(book["output_path"]) / "cache")
        approved = {"version": 1, "batch_id": batch_id, "preflight_version": report["version"],
                    "task_type": report["task_type"], "book_limit": report["book_limit"], "books": books,
                    "config_snapshot": snapshot, "decisions": report["decisions"], "report": report,
                    "request": BatchSpec.from_mapping(raw).to_mapping()}
        if report.get("resume_batch_id"):
            from ModuleFolders.Service.TaskRuntime.task_records import saved_records
            from .manifest import load_batch_manifest

            prior = next((record.get("batch_snapshot") for record in reversed(saved_records())
                          if record.get("is_batch") and batch_id in {record.get("batch_id"), record.get("task_id")}
                          and isinstance(record.get("batch_snapshot"), dict)), None)
            if prior is None:
                prior = load_batch_manifest(Path(books[0]["output_path"]).parent).get("resume_snapshot")
            if isinstance(prior, dict):
                approved["resume_snapshot"] = copy.deepcopy(prior)
        approved["approval_digest"] = _digest(approved)
        return approved

    def resume_request(self, record: Mapping, *, keep_concurrency: bool = False) -> dict:
        """Rebuild a reviewable resume draft from the recorded batch's own manifest."""
        from .manifest import load_batch_manifest

        books = record.get("books") or []
        try:
            roots = {Path(book["output_path"]).parent.resolve() for book in books}
            if len(roots) != 1:
                raise ValueError("Missing batch output directory")
            root = roots.pop()
            approved = load_batch_manifest(root)
            if approved["batch_id"] != record.get("batch_id"):
                raise ValueError("The recorded batch identity changed")
            paths = {book["child_id"]: str(Path(book["output_path"]).resolve()) for book in books}
            if paths != {book["child_id"]: str(Path(book["output_path"]).resolve()) for book in approved["books"]}:
                raise ValueError("The recorded book outputs changed")
            self.validate_approved(approved)
            request = copy.deepcopy(approved["request"])
            request.update({"output_path": str(root), "resume": True, "output_policy": "resume",
                            "inputs": [{"input_path": book["input_path"], "volume": book.get("volume") or None,
                                        "series": book.get("series") or ""} for book in approved["books"]]})
            decisions = request.setdefault("decisions", {})
            decisions.update(confirmed=False, risk_confirmed=False)
            if decisions.get("risk_policy") != "auto":
                decisions.pop("risk_policy", None)
            if keep_concurrency:
                request["max_parallel_books"] = approved["book_limit"]
                request["concurrency_budget"] = {
                    phase: sum(book["phase_concurrency"][phase] for book in approved["books"])
                    for phase in approved["books"][0]["phase_concurrency"]
                }
                decisions.update(book_policy="keep", risk_policy="auto", risk_confirmed=True)
            self.preview(request)
            return BatchSpec.from_mapping(request).to_mapping()
        except (OSError, KeyError, TypeError, ValueError) as exc:
            if isinstance(exc, BatchPreflightError):
                raise
            raise BatchPreflightError("batch_resume_unavailable", "The original batch manifest or cache is unavailable; verify its output directory") from exc

    def validate_approved(self, approved: Mapping) -> dict:
        result = validate_approval_integrity(approved)
        for book in result.get("books", []):
            try:
                if source_fingerprint(book["input_path"]) != book["source_fingerprint"]:
                    raise BatchPreflightError("input_changed", "A batch input changed after confirmation")
            except (OSError, ValueError) as exc:
                if isinstance(exc, BatchPreflightError):
                    raise
                raise BatchPreflightError("input_changed", "A confirmed batch input is no longer available") from exc
            try:
                task = TaskSpec.from_mapping(book["task_spec"])
                from dataclasses import replace
                for phase, snapshot in book.get("phase_snapshots", {}).items():
                    selected = book.get("phase_profiles", {}).get(phase, {})
                    current = self.load_config(replace(task, profile=selected.get("profile") or task.profile,
                                                      rules_profile=selected.get("rules_profile") or task.rules_profile))
                    restore_runtime_snapshot(current, snapshot)
            except (ValueError, KeyError, OSError) as exc:
                raise BatchPreflightError("snapshot_unavailable", "A confirmed task snapshot or interface is unavailable") from exc
        if not result.get("books"):
            raise BatchPreflightError("invalid_batch", "The batch contains no books")
        return result
