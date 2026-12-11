"""Authenticated maintenance adapters; long work is owned by the shared job manager."""
from fastapi import APIRouter, HTTPException

from ModuleFolders.Service.TaskRuntime.jobs import JobConflict, get_job_manager
from Tools.APIServer.job_contracts import JobResponse
from Tools.APIServer.maintenance_contracts import (
    UpdateInfoResponse, UpdateRequest,
)
from Tools.APIServer.responses import ERROR_RESPONSES

router = APIRouter(prefix="/api/maintenance", tags=["maintenance"])


def _maintenance():
    try:
        from ModuleFolders.Service.TaskRuntime import maintenance
        return maintenance
    except ImportError as exc:
        raise HTTPException(status_code=503, detail="Maintenance runtime dependencies are unavailable") from exc


def _confirmed(request):
    if request.confirmed is not True:
        raise HTTPException(status_code=409, detail="Explicit maintenance confirmation is required")


def _start(kind, work):
    try:
        return get_job_manager().start(kind, work)
    except JobConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/updates", response_model=UpdateInfoResponse, responses=ERROR_RESPONSES)
def get_update_info():
    return _maintenance().update_info()


@router.post("/updates/start", response_model=JobResponse, responses=ERROR_RESPONSES)
def start_update(request: UpdateRequest):
    _confirmed(request)
    if request.target == "application" and request.channel == "build":
        raise HTTPException(status_code=422, detail="Only Web assets support local build")
    if request.target == "web" and request.channel == "main":
        raise HTTPException(status_code=422, detail="Web assets support stable or preview releases")
    maintenance = _maintenance()
    return _start("maintenance-update", lambda cancel: maintenance.apply_update(request, cancel))


@router.api_route("/manga/{retired_path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
def retired_manga_maintenance(retired_path: str):
    from ModuleFolders.Infrastructure.MangaFeatureGuard import MANGA_RETIRED_MESSAGE
    raise HTTPException(status_code=410, detail=MANGA_RETIRED_MESSAGE)
