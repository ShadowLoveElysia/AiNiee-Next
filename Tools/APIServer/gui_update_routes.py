"""Authenticated GUI update adapters backed by the shared task owner."""
import uuid

from fastapi import APIRouter, HTTPException, Request
import requests

from ModuleFolders.Infrastructure.ApiSecurity import is_mcp_request
from ModuleFolders.Infrastructure.RemoteAccessPolicy import is_loopback_bind_host
from ModuleFolders.Infrastructure.TaskConfig.ConfigProfileService import ConfigConflictError
from ModuleFolders.Service.TaskRuntime.GuiUpdateService import GuiUpdateError, get_gui_update_service
from ModuleFolders.Service.TaskRuntime.jobs import JobConflict
from Tools.APIServer.gui_update_contracts import (
    GuiAboutResponse, GuiUpdatePreferences, GuiUpdatePreferencesRequest,
    GuiUpdateCheckRequest, GuiUpdateCheckResponse, GuiUpdateStartRequest, GuiUpdateCancelResponse,
)
from Tools.APIServer.job_contracts import JobResponse
from Tools.APIServer.responses import ERROR_RESPONSES

router = APIRouter(prefix="/api/gui", tags=["gui-updates"])


def _call(operation, *args):
    try:
        return operation(*args)
    except GuiUpdateError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    except (ConfigConflictError, JobConflict) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Unknown update request") from exc
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail="无法获取项目更新，请检查网络后重试。") from exc
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=503, detail="GUI update configuration or metadata is unavailable") from exc


def _browser_request(request):
    if is_mcp_request(request):
        raise HTTPException(status_code=403, detail="GUI updates require an interactive browser session")
    service = get_gui_update_service()
    if service.desktop and (not request.client or not is_loopback_bind_host(request.client.host)):
        raise HTTPException(status_code=403, detail="Desktop updates require a local browser session")
    return service


@router.get("/about", response_model=GuiAboutResponse, responses=ERROR_RESPONSES)
def about():
    return _call(get_gui_update_service().about)


@router.get("/updates/preferences", response_model=GuiUpdatePreferences, responses=ERROR_RESPONSES)
def preferences():
    return _call(get_gui_update_service().preferences)


@router.put("/updates/preferences", response_model=GuiUpdatePreferences, responses=ERROR_RESPONSES)
def save_preferences(body: GuiUpdatePreferencesRequest):
    return _call(get_gui_update_service().save_preferences, body.channel, body.auto_check, body.expected_revision, body.source)


@router.post("/updates/check", response_model=GuiUpdateCheckResponse, responses=ERROR_RESPONSES)
def check(body: GuiUpdateCheckRequest):
    return _call(get_gui_update_service().check, body.channel, body.source)


@router.post("/updates/start", response_model=JobResponse, responses=ERROR_RESPONSES)
def start(body: GuiUpdateStartRequest, request: Request):
    return _call(_browser_request(request).start, body.channel, body.target_id.hex, body.request_id.hex, body.confirmed, body.source)


@router.get("/updates/requests/{request_id}", response_model=JobResponse, responses=ERROR_RESPONSES)
def request_status(request_id: uuid.UUID, request: Request):
    return _call(_browser_request(request).request_status, request_id.hex)


@router.post("/updates/requests/{request_id}/stop", response_model=GuiUpdateCancelResponse, responses=ERROR_RESPONSES)
def stop_request(request_id: uuid.UUID, request: Request):
    return _call(_browser_request(request).cancel_request, request_id.hex)
