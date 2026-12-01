"""Bounded execution summaries containing settings and counters, never source text or credentials."""
from copy import deepcopy
from pathlib import Path
from datetime import datetime, timezone
import os

from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from ModuleFolders.Infrastructure.TaskConfig.RuntimeOverrides import apply_runtime_overrides, task_runtime_overrides
from ModuleFolders.Infrastructure.SensitiveData import sanitize_sensitive_data


def capture(spec):
    from .preflight import preview_task
    config = profiles.load_effective_config(active_profile_name=spec.profile, active_rules_profile_name=spec.rules_profile, create_missing=False)
    config = apply_runtime_overrides(config, task_runtime_overrides(spec.to_mapping()), spec.task_type)
    preview = preview_task(spec)
    apis = [step["summary"] for step in preview["steps"].values() if step["summary"]["role"] in {"translate", "polish"}]
    threads = {item["threads"] for item in apis}
    return {"input_path": spec.input_path, "output_path": preview.get("resolved_output_path"), "task_type": spec.task_type,
            "profile": config.get("active_profile"), "rules_profile": config.get("active_rules_profile"),
            "source_lang": spec.source_lang or config.get("source_language"), "target_lang": spec.target_lang or config.get("target_language"),
            "threads": next(iter(threads)) if len(threads) == 1 else None, "apis": apis,
            "lines_limit": config.get("lines_limit"), "tokens_limit": config.get("tokens_limit"),
            "tokens_limit_switch": config.get("tokens_limit_switch"), "retry": config.get("retry_count"),
            "timeout": config.get("request_timeout"), "rounds": config.get("round_limit")}


def current(manager):
    detail = getattr(manager, "execution_detail", None)
    if not detail or not manager.task_id:
        return None
    if isinstance(detail.get("batch"), dict):
        detail = {**capture_batch(detail["batch"]), "batch_snapshot": deepcopy(detail.get("batch_snapshot"))}
    return sanitize_sensitive_data({**deepcopy(detail), "task_id": manager.task_id, "status": manager._canonical_status(),
            "started_at": manager.started_at, "finished_at": manager.finished_at,
            "elapsed_seconds": manager.stats.get("elapsedTime") if manager.started_at else None,
            "total_tokens": manager.stats.get("totalTokens") if manager.started_at else None})


def _path():
    return Path(profiles.RESOURCE_PATH) / "task_runs.json"


@profiles.config_transaction()
def saved_records():
    path = _path()
    records = profiles.load_json_file(str(path), {}).get("records", []) if path.exists() else []
    return [item for item in records if isinstance(item, dict) and item.get("task_id")][-100:]


@profiles.config_transaction()
def save(record):
    if not record or not record.get("input_path"):
        return
    records = [item for item in saved_records() if item["task_id"] != record["task_id"]]
    profiles.atomic_write_json(str(_path()), {"records": (records + [sanitize_sensitive_data(record)])[-100:]})


def capture_batch(approved):
    books = [{key: deepcopy(book.get(key)) for key in (
        "child_id", "input_path", "output_path", "volume", "series", "phase_concurrency",
    )} for book in approved.get("books", [])]
    return {"input_path": books[0]["input_path"] if books else None, "task_type": approved.get("task_type"),
            "is_batch": True, "batch_id": approved.get("batch_id"), "book_limit": approved.get("book_limit"),
            "preflight_version": approved.get("preflight_version"), "books": books}


def save_batch(approved, snapshot, *, task_id=None, run_id=None):
    record = {**capture_batch(approved), "task_id": task_id or approved.get("batch_id"), "run_id": run_id,
              "status": snapshot.get("status", "failed"), "batch_snapshot": deepcopy(snapshot),
              "finished_at": datetime.now(timezone.utc).isoformat()}
    counters = snapshot.get("stats", snapshot.get("metrics", {}))
    record["total_tokens"] = counters.get("total_tokens", counters.get("totalTokens"))
    save(record)


def completed_step(host, role, input_path, output_path, statistics):
    runtime = host.task_executor.config
    platform = getattr(runtime, "target_platform", None)
    provider = getattr(runtime, "platforms", {}).get(platform, {})
    return {"input_path": input_path, "output_path": output_path, "role": role,
            "profile": host.active_profile_name, "rules_profile": host.active_rules_profile_name,
            "source_lang": getattr(runtime, "source_language", None), "target_lang": getattr(runtime, "target_language", None),
            "threads": getattr(runtime, "actual_thread_counts", None),
            "apis": [{"role": role, "provider": provider.get("name") or platform,
                      "model": getattr(runtime, "model", None) or provider.get("model"),
                      "threads": getattr(runtime, "actual_thread_counts", None)}],
            "lines_limit": getattr(runtime, "lines_limit", None), "tokens_limit": getattr(runtime, "tokens_limit", None),
            "tokens_limit_switch": getattr(runtime, "tokens_limit_switch", None), "retry": getattr(runtime, "retry_count", None),
            "timeout": getattr(runtime, "request_timeout", None), "rounds": getattr(runtime, "round_limit", None),
            "elapsed_seconds": statistics.get("time"), "total_tokens": statistics.get("token")}


@profiles.config_transaction()
def save_queue_step(task, step, successful):
    from ModuleFolders.Infrastructure.TaskContract import normalize_task_name
    kind = normalize_task_name(task.task_type)
    run_id = os.environ.get("AINIEE_WEB_TASK_ID") or task.process_start_time
    previous = next((item for item in saved_records() if item["task_id"] == task.task_id and item.get("run_id") == run_id), {})
    stages = dict(previous.get("stages", {}))
    if step["role"] in stages:
        stages = {}
    stages[step["role"]] = step
    finished = successful and (kind != "all_in_one" or "polish" in stages)
    record = {**step, "task_id": task.task_id, "run_id": run_id, "task_type": kind, "stages": stages,
              "status": "completed" if finished else "partial" if successful else "failed",
              "finished_at": datetime.now(timezone.utc).isoformat(),
              "apis": [api for stage in stages.values() for api in stage["apis"]]}
    for field in ("elapsed_seconds", "total_tokens"):
        values = [stage.get(field) for stage in stages.values()]
        record[field] = sum(values) if all(isinstance(value, (int, float)) for value in values) else None
    save(record)


def list_records(manager):
    records = saved_records()
    with manager._lock:
        active = current(manager)
    if active:
        records = [item for item in records if item["task_id"] != active["task_id"]] + [active]
    return list(reversed(records))
