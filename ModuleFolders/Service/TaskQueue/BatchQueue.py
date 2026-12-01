"""Adapt the shared batch scheduler to one transactionally owned queue position."""
from __future__ import annotations

import copy
import json
import os
from pathlib import Path
import sys
import time

from ModuleFolders.Base.Base import Base
from ModuleFolders.Infrastructure.SensitiveData import sanitize_sensitive_data
from ModuleFolders.Infrastructure.TaskConfig.TaskType import TaskType


def process_ordered_queue(queue, host):
    """Finish each row, including its complete batch, before claiming the next row."""
    while not queue._automation_stop_requested and Base.work_status != Base.STATUS.STOPING:
        if not queue.hot_reload_queue(quiet=True) or not queue._cleanup_stale_locks_or_fail():
            return False
        selected = None
        for index, task in enumerate(queue.tasks):
            if queue._is_external_agent_task(task):
                if not task.locked and task.status in {"waiting", "translated"}:
                    if not queue._set_external_agent_status(index, "waiting_for_agent"):
                        return False
                continue
            if queue.can_modify_task(index) and task.status in {"waiting", "translated"}:
                selected = task
                break
        if selected is None:
            return True
        previous_status = selected.status
        if not queue.mark_task_executing(selected):
            return False
        if selected.batch is None and os.environ.get("AINIEE_BACKEND_WORKER") == "1":
            _emit({"parent_task_id": os.environ.get("AINIEE_WEB_TASK_ID"), "snapshot": None})
        if selected.batch is not None:
            final_status = queue._run_batch_task(host, selected)
        elif queue._task_has_workflow(selected):
            result = queue._run_workflow_task(host, selected)
            final_status = {"interrupted": "stopped", "completed": "completed", "partial": "partial", "enqueued": "enqueued"}.get(result, "error")
        else:
            final_status = queue._run_ordered_single(host, selected, previous_status)
        if not queue.mark_task_completed(selected.task_id, final_status, getattr(selected, "_automation_final_state", None)):
            return False
    return True


def run_ordered_single(queue, host, task, previous_status):
    if task.task_type not in {TaskType.TRANSLATION, TaskType.POLISH, TaskType.TRANSLATE_AND_POLISH}:
        return "error"
    if previous_status != "translated" and task.task_type != TaskType.POLISH:
        if not queue._run_single_step(host, task, TaskType.TRANSLATION, resume=bool(task.resume)):
            return "stopped" if Base.work_status == Base.STATUS.STOPING else "error"
    if task.task_type in {TaskType.POLISH, TaskType.TRANSLATE_AND_POLISH}:
        if queue._automation_stop_requested or Base.work_status == Base.STATUS.STOPING:
            return "stopped"
        if not queue._run_single_step(host, task, TaskType.POLISH, resume=True):
            return "stopped" if Base.work_status == Base.STATUS.STOPING else "error"
    return "stopped" if Base.work_status == Base.STATUS.STOPING else "completed"


def record_snapshot(queue, index, snapshot):
    task = queue.tasks[index]
    previous = copy.deepcopy(task.extra)
    task.extra["batch_snapshot"] = sanitize_sensitive_data(snapshot)
    if queue.save_tasks():
        return True
    task.extra = previous
    return False


def _emit(message):
    sys.stdout.write("[BATCH_SNAPSHOT] " + json.dumps(message, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def run_batch_task(queue, host, task):
    from ModuleFolders.Service.BatchTask.preflight import BatchPreflightService
    from ModuleFolders.Service.BatchTask.runtime import BatchScheduler
    from ModuleFolders.Service.TaskRuntime.task_records import save_batch

    lost_claim = False
    last_heartbeat = last_publish = 0.0
    last_status = None

    def should_stop():
        nonlocal lost_claim, last_heartbeat
        if queue._automation_stop_requested or Base.work_status == Base.STATUS.STOPING or lost_claim:
            return True
        now = time.monotonic()
        if now - last_heartbeat >= 1:
            last_heartbeat = now
            lost_claim = not queue.update_task_activity(task.task_id)
        return lost_claim

    def publish(snapshot):
        nonlocal last_publish, last_status
        now = time.monotonic()
        status = snapshot.get("status")
        if now - last_publish < 0.5 and status == last_status:
            return
        last_publish, last_status = now, status
        if os.environ.get("AINIEE_BACKEND_WORKER") == "1":
            _emit({"parent_task_id": os.environ.get("AINIEE_WEB_TASK_ID"), "queue_task_id": task.task_id,
                   "batch_id": task.batch["batch_id"], "run_id": task.process_start_time,
                   "snapshot": sanitize_sensitive_data(snapshot)})
        else:
            from ModuleFolders.UserInterface.BatchTaskTerminal import show_queue_batch_snapshot
            show_queue_batch_snapshot(host, snapshot)

    try:
        root = getattr(host, "PROJECT_ROOT", None) or str(Path(__file__).resolve().parents[3])
        approved = BatchPreflightService(project_root=root).validate_approved(task.batch)
        snapshot = BatchScheduler(approved, project_root=root, should_stop=should_stop, on_snapshot=publish).run()
        if not queue._record_batch_snapshot(task.task_id, snapshot):
            return "error"
        try:
            save_batch(approved, snapshot, task_id=task.task_id, run_id=task.process_start_time)
        except (OSError, ValueError):
            queue.warning("Batch execution records could not be saved.")
        return {"completed": "completed", "success": "completed", "partial": "partial",
                "partial_failed": "partial", "stopped": "stopped"}.get(str(snapshot.get("status")), "error")
    except (ValueError, OSError, RuntimeError) as exc:
        failed = {"status": "failed", "error_code": getattr(exc, "code", "batch_failed")}
        queue._record_batch_snapshot(task.task_id, failed)
        publish(failed)
        queue.error(f"Batch queue task could not run: {getattr(exc, 'code', type(exc).__name__)}")
        return "stopped" if should_stop() else "error"
