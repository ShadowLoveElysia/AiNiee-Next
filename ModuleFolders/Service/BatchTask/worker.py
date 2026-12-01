"""Execute one approved book using existing task paths and isolated runtime settings."""
from __future__ import annotations

import os
from pathlib import Path
import threading
import time

from .client import emit_event, rpc, set_phase
from .preparation import validate_book_source


def phase_config(book: dict, phase: str, api_key: str | None = None) -> dict:
    from ModuleFolders.Infrastructure.TaskConfig.ConfigProfileService import load_effective_config
    from ModuleFolders.Infrastructure.TaskConfig.RuntimeSnapshot import restore_runtime_snapshot

    spec = book["task_spec"]
    selected = book.get("phase_profiles", {}).get(phase, {})
    current = load_effective_config(active_profile_name=selected.get("profile") or spec.get("profile"),
        active_rules_profile_name=selected.get("rules_profile") or spec.get("rules_profile"), create_missing=False)
    snapshot = book.get("phase_snapshots", {}).get(phase, book["config_snapshot"])
    config = restore_runtime_snapshot(current, snapshot)
    config.update(label_input_path=book["input_path"], label_output_path=book["output_path"],
                  polishing_output_path=book["output_path"], auto_set_output_path=False,
                  translation_execution_mode="default_api", enable_operation_logging=False,
                  show_detailed_logs=False)
    config.pop("_task_runtime_overrides", None)
    if api_key:
        config["api_key"] = api_key
        interface = config.get("api_settings", {}).get(phase) or config.get("target_platform")
        if interface in config.get("platforms", {}):
            config["platforms"][interface]["api_key"] = api_key
    return config


def _watch_scheduler() -> None:
    import psutil
    pid = int(os.environ["AINIEE_BATCH_SCHEDULER_PID"])
    try:
        created = psutil.Process(pid).create_time()
    except psutil.Error:
        _exit_with_descendants()
    while True:
        time.sleep(.5)
        try:
            if psutil.Process(pid).create_time() != created:
                _exit_with_descendants()
        except psutil.Error:
            _exit_with_descendants()


def _exit_with_descendants() -> None:
    import psutil
    from ModuleFolders.Service.TaskRuntime.processes import OwnedProcessTree

    class ChildHandle:
        def __init__(self, process):
            self.process, self.pid = process, process.pid

        def poll(self):
            return None if OwnedProcessTree._alive(self.process) else 0

        def wait(self, timeout=None):
            try:
                return self.process.wait(timeout=timeout)
            except psutil.TimeoutExpired as exc:
                import subprocess
                raise subprocess.TimeoutExpired("book descendant", timeout) from exc

    current = psutil.Process()
    try:
        for child in current.children():
            OwnedProcessTree(ChildHandle(child), grouped=False,
                             launched_at=current.create_time()).terminate(timeout=3)
    finally:
        os._exit(130)


def main() -> int:
    bootstrap = rpc({"kind": "bootstrap"})
    book, task_type = bootstrap["book"], bootstrap["task_type"]
    api_key = os.environ.pop("AINIEE_WEB_TASK_API_KEY", None)
    threading.Thread(target=_watch_scheduler, daemon=True).start()
    # Backend-worker mode disables CLIMenu preference/profile writes.
    os.environ["AINIEE_BACKEND_WORKER"] = "1"
    for key in ("AINIEE_INTERNAL_API_URL", "AINIEE_WEB_TASK_ID", "AINIEE_RUNTIME_SNAPSHOT_FILE"):
        os.environ.pop(key, None)
    from ainiee_cli import CLIMenu
    from ModuleFolders.Base.Base import Base
    from ModuleFolders.Base.EventManager import EventManager
    from ModuleFolders.Infrastructure.TaskConfig.TaskType import TaskType

    host = CLIMenu()
    host._runtime_task_active = True
    phases = ("translate", "polish") if task_type == "all_in_one" else (task_type,)
    current_phase = phases[0]
    last_stats = {}

    def report(_event, payload):
        if isinstance(payload, dict) and payload.get("phase") == current_phase:
            last_stats.update(payload)
            emit_event(payload, phase=current_phase)

    events = EventManager.get_singleton()
    events.subscribe(Base.EVENT.TASK_UPDATE, report)
    try:
        for index, phase in enumerate(phases):
            current_phase = phase
            last_stats.clear()
            set_phase(phase)
            host.config = phase_config(book, phase, api_key)
            host.runtime_config_overrides = {}
            validate_book_source(book)
            emit_event({"status": "running", "configured_concurrency": book["phase_concurrency"][phase]})
            ok = host.run_task(TaskType.POLISH if phase == "polish" else TaskType.TRANSLATION,
                target_path=book["input_path"], continue_status=bool(book["task_spec"].get("resume")) or index > 0 or (Path(book["output_path"]) / "cache" / "AinieeCacheData.json").is_file(),
                non_interactive=True, web_mode=True, from_queue=True, skip_prompt_validation=True,
                save_runtime_config=False, skip_preflight=True, execution_mode="default_api",
                export_format=book["task_spec"].get("export_format"))
            missing = (last_stats.get("work_total") is not None and
                       last_stats.get("work_completed", 0) < last_stats["work_total"])
            if not ok or missing:
                emit_event({"status": "failed", "error_summary": "Book phase did not complete all effective work"})
                return 1
        emit_event({"status": "completed"})
        return 0
    except Exception as exc:
        # External errors may contain source text or credentials; expose only their type.
        summary = ("Input changed after preflight; check this book again (input_changed)"
                   if getattr(exc, "code", None) == "input_changed" else f"Book execution failed ({type(exc).__name__})")
        emit_event({"status": "failed", "error_summary": summary})
        return 1
    finally:
        events.unsubscribe(Base.EVENT.TASK_UPDATE, report)


if __name__ == "__main__":
    raise SystemExit(main())
