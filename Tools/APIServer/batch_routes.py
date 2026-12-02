"""Thin public HTTP adapters; scheduling and preflight remain transport-independent."""
from typing import Any

from fastapi import APIRouter, HTTPException, Response

from ModuleFolders.Infrastructure.SensitiveData import sanitize_sensitive_data
from ModuleFolders.Service.BatchTask.preflight import BatchPreflightService
from Tools.APIServer.batch_contracts import BatchPreflightPayload, BatchStartPayload
from Tools.APIServer.responses import ERROR_RESPONSES


router = APIRouter(prefix="/api/task/batch", tags=["batch-tasks"])


def service():
    from Tools.APIServer import application

    manager = application.task_manager
    return BatchPreflightService(project_root=manager.project_root, load_config=manager._load_task_config, reuse_resume_decisions=True)


def _call(function, *args, **kwargs):
    try:
        return function(*args, **kwargs)
    except FileNotFoundError as exc:
        raise HTTPException(404, "A batch input or snapshot is no longer available") from exc
    except PermissionError as exc:
        raise HTTPException(403, "A batch resource is not accessible") from exc
    except ValueError as exc:
        report = getattr(exc, "report", None)
        detail = {"code": getattr(exc, "code", "INVALID_BATCH"), "message": str(exc)}
        if report is not None:
            detail["report"] = sanitize_sensitive_data(report)
        raise HTTPException(409 if report is not None else 422, detail) from exc
    except (OSError, RuntimeError) as exc:
        raise HTTPException(503, "The batch operation is unavailable") from exc


def _check_available(operations):
    from ModuleFolders.Service.TaskRuntime.operations import TaskOperationError

    try:
        operations._check_conflict()
    except TaskOperationError as exc:
        raise HTTPException(409, str(exc)) from exc


def prepare_queue_batch(declaration: dict, *, task_type) -> dict:
    """Confirm the same draft for enqueue without starting a worker."""
    from ModuleFolders.Infrastructure.SensitiveData import split_sensitive_data

    if not isinstance(declaration, dict):
        raise HTTPException(422, "A batch declaration must be an object")
    _, secrets = split_sensitive_data(declaration)
    if secrets:
        raise HTTPException(422, "Queue batches use profile credentials; credential overrides cannot be persisted")
    payload = {**declaration, "task_type": task_type}
    try:
        normalized = BatchStartPayload.model_validate(payload)
    except ValueError as exc:
        raise HTTPException(422, "A queue batch requires the preflight version and explicit decisions") from exc
    return _call(service().confirm, normalized.to_batch_mapping(), normalized.preflight_version,
                 normalized.decisions.model_dump(exclude_none=True))


@router.post("/preflight", response_model=dict[str, Any], responses=ERROR_RESPONSES)
def preflight(payload: BatchPreflightPayload, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return sanitize_sensitive_data(_call(service().preview, payload.to_batch_mapping()))


@router.post("/start", response_model=dict[str, Any], responses=ERROR_RESPONSES)
def start(payload: BatchStartPayload, response: Response):
    from Tools.APIServer import application

    response.headers["Cache-Control"] = "no-store"
    operations = application._task_operations()
    _check_available(operations)
    approved = _call(
        service().confirm, payload.to_batch_mapping(), payload.preflight_version,
        payload.decisions.model_dump(exclude_none=True),
    )
    with application.task_manager._lock:
        _check_available(operations)
        task_id = _call(application.task_manager.start_batch, approved, api_key=payload.api_key)
        if not task_id:
            raise HTTPException(409, "The task owner is busy or could not start this batch")
        return {
            "success": True, "task_id": task_id, "is_batch": True,
            "status": application.task_manager.lifecycle_status,
            "running": application.task_manager._task_contract()["running"],
        }


@router.get("/{task_id}", response_model=dict[str, Any], responses=ERROR_RESPONSES)
def status(task_id: str, response: Response):
    from Tools.APIServer import application

    response.headers["Cache-Control"] = "no-store"
    snapshot = application.task_manager.batch_status(task_id)
    if snapshot is None:
        from ModuleFolders.Service.TaskRuntime.task_records import saved_records
        record = next((item for item in reversed(saved_records())
                       if item.get("is_batch") and task_id in {item.get("task_id"), item.get("batch_id")}), None)
        if record is not None and isinstance(record.get("batch_snapshot"), dict):
            snapshot = {**record["batch_snapshot"], "task_id": task_id, "running": False,
                        "status": record.get("status", record["batch_snapshot"].get("status")),
                        "started_at": record.get("started_at"), "finished_at": record.get("finished_at")}
    if snapshot is None:
        raise HTTPException(404, "Batch task not found")
    return sanitize_sensitive_data(snapshot)


@router.get("/{task_id}/children/{child_id}", response_model=dict[str, Any], responses=ERROR_RESPONSES)
def child_status(task_id: str, child_id: str, response: Response):
    snapshot = status(task_id, response)
    for book in snapshot.get("books", snapshot.get("children", [])):
        if str(book.get("child_id")) == child_id:
            return book
    raise HTTPException(404, "Batch child task not found")


@router.get("/{task_id}/resume", response_model=dict[str, Any], responses=ERROR_RESPONSES)
def resume_preview(task_id: str, response: Response):
    from Tools.APIServer import application
    from ModuleFolders.Service.TaskRuntime.task_records import list_records

    response.headers["Cache-Control"] = "no-store"
    _check_available(application._task_operations())
    record = next((item for item in list_records(application.task_manager)
                   if item.get("is_batch") and task_id in {item.get("task_id"), item.get("batch_id")}), None)
    if record is None:
        raise HTTPException(404, "Batch execution record not found")
    if record.get("status") not in {"stopped", "cancelled", "interrupted", "failed", "error", "partial", "partial_failed", "partial_failure"}:
        raise HTTPException(409, "Only stopped or incomplete batches can be resumed")
    return {"batch_id": record["batch_id"], "request": sanitize_sensitive_data(_call(service().resume_request, record, keep_concurrency=True))}
