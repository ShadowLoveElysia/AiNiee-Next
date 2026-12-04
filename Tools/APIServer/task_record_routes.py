"""Safe execution summaries and explicit re-export jobs for the browser workspace."""
from typing import Any, Literal
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from ModuleFolders.Infrastructure.TaskConfig.ConfigProfileService import ConfigConflictError
from ModuleFolders.Service.TaskRuntime import exports, task_records
from ModuleFolders.Service.TaskRuntime.jobs import JobConflict, get_job_manager
from ModuleFolders.Service.TaskRuntime.manager import TaskManager
from Tools.APIServer.provider_routes import _web_caller
from Tools.APIServer.job_contracts import JobResponse
from Tools.APIServer.responses import ERROR_RESPONSES, diagnostic_error_headers

router = APIRouter(prefix="/api/task-records", tags=["task-records"])


class ExportPreview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    input_path: str = Field(min_length=1)
    output_path: str | None = None
    profile: str | None = None
    rules_profile: str | None = None
    cache_variant: Literal["main", "proofread"] | None = "main"


class ExportRequest(ExportPreview):
    cache_variant: Literal["main", "proofread"] = "main"
    output_path: str = Field(min_length=1)
    destination_path: str = Field(min_length=1)
    expected_cache_revision: str = Field(min_length=1)
    expected_config_revision: str = Field(min_length=1)
    strict_export: StrictBool = True
    export_format: Literal["epub", "mobi", "azw3", "fb2", "pdf", "txt", "docx", "htmlz", "kepub"] | None = None
    confirmed: StrictBool = False


class ExportPlan(BaseModel):
    output_path: str
    destination_path: str
    cache_variant: str
    cache_revision: str
    config_revision: str
    available_variants: list[Literal["main", "proofread"]]


def _call(function, *args):
    try:
        return function(*args)
    except (ConfigConflictError, JobConflict) as exc:
        raise HTTPException(409, "The task, cache or configuration changed; reload before exporting", headers=diagnostic_error_headers(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(404, "The source or selected cache is missing; choose the project's output directory", headers=diagnostic_error_headers(exc)) from exc
    except exports.SourceCacheMismatch as exc:
        raise HTTPException(422, "The selected cache does not match the original input. Check both paths before exporting.", headers=diagnostic_error_headers(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, "Invalid export selection") from exc
    except OSError as exc:
        raise HTTPException(503, "Execution records or project files are unavailable", headers=diagnostic_error_headers(exc)) from exc


@router.get("", response_model=list[dict[str, Any]], responses=ERROR_RESPONSES)
def records(request: Request, response: Response):
    _web_caller(request)
    response.headers["Cache-Control"] = "no-store"
    return _call(task_records.list_records, TaskManager())


@router.post("/export-preview", response_model=ExportPlan, responses=ERROR_RESPONSES)
def preview_export(payload: ExportPreview, request: Request):
    _web_caller(request)
    return _call(exports.preview, payload)


@router.post("/export", response_model=JobResponse, responses=ERROR_RESPONSES)
def start_export(payload: ExportRequest, request: Request):
    _web_caller(request)
    if not payload.confirmed:
        raise HTTPException(409, "Confirm the export destination before continuing")
    prepared = _call(exports.prepare, payload)
    return _call(get_job_manager().start, "cache-export", lambda cancel: exports.run(payload, prepared, cancel))


@router.get("/exports/{job_id}/file", response_class=FileResponse, responses=ERROR_RESPONSES)
def download_export(job_id: str, path: str, request: Request):
    _web_caller(request)
    try:
        job = get_job_manager().status(job_id)
        if job["kind"] != "cache-export" or job["status"] != "completed":
            raise FileNotFoundError(path)
        file = exports.download_file(job["result"], path)
    except (KeyError, FileNotFoundError) as exc:
        raise HTTPException(404, "Export file is not available", headers=diagnostic_error_headers(exc)) from exc
    except OSError as exc:
        raise HTTPException(503, "Unable to read the export file", headers=diagnostic_error_headers(exc)) from exc
    return FileResponse(file, filename=file.name, headers={"Cache-Control": "no-store"})
