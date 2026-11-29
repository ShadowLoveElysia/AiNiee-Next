"""Authenticated browser provider settings and local logo delivery."""
from fastapi import APIRouter, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse

from ModuleFolders.Infrastructure.ApiSecurity import is_mcp_request
from ModuleFolders.Infrastructure.TaskConfig.ConfigProfileService import ConfigConflictError
from ModuleFolders.Service.TaskRuntime import provider_logos, providers
from Tools.APIServer.provider_contracts import (
    ProviderCreateRequest, ProviderLogo, ProviderLogoPathRequest,
    ProviderSelectRequest, ProviderUpdateRequest, ProvidersDocument, ProviderOrderRequest, ProviderDuplicateRequest,
)
from Tools.APIServer.responses import ERROR_RESPONSES


router = APIRouter(prefix="/api/providers", tags=["providers"])


def _web_caller(request):
    from Tools.APIServer import application
    if is_mcp_request(request) or not application._has_valid_web_session(request):
        raise HTTPException(403, "Provider settings require an authenticated Web session")
    return application._caller_context(request)


def _call(function, *args):
    try:
        return function(*args)
    except ConfigConflictError as exc:
        raise HTTPException(409, "Configuration changed; reload before saving") from exc
    except provider_logos.LogoTooLarge as exc:
        raise HTTPException(413, "Logo exceeds the accepted size") from exc
    except (KeyError, FileNotFoundError) as exc:
        raise HTTPException(404, "Requested provider resource does not exist") from exc
    except PermissionError as exc:
        raise HTTPException(403, "Provider resource is not accessible") from exc
    except (ValueError, TypeError) as exc:
        raise HTTPException(422, "Invalid provider settings or logo image") from exc
    except (OSError, RuntimeError, ImportError) as exc:
        raise HTTPException(503, "Provider settings operation is unavailable") from exc


@router.get("", response_model=ProvidersDocument, responses=ERROR_RESPONSES, openapi_extra={"x-allowed-channels": ["web"]})
def list_providers(request: Request, response: Response):
    _web_caller(request)
    response.headers["Cache-Control"] = "no-store"
    return _call(providers.providers_document)


@router.post("", response_model=ProvidersDocument, responses=ERROR_RESPONSES, openapi_extra={"x-allowed-channels": ["web"]})
def create_provider(payload: ProviderCreateRequest, request: Request, response: Response):
    caller = _web_caller(request)
    response.headers["Cache-Control"] = "no-store"
    return _call(providers.create_provider, payload.name, payload.template_id, payload.expected_revision, caller)


@router.put("/order", response_model=ProvidersDocument, responses=ERROR_RESPONSES, openapi_extra={"x-allowed-channels": ["web"]})
def order_providers(payload: ProviderOrderRequest, request: Request, response: Response):
    caller = _web_caller(request)
    response.headers["Cache-Control"] = "no-store"
    return _call(providers.order_providers, payload.ids, payload.expected_revision, caller)


@router.post("/logos/upload", response_model=ProviderLogo, responses=ERROR_RESPONSES, openapi_extra={"x-allowed-channels": ["web"]})
async def upload_logo(request: Request, response: Response, file: UploadFile = File(...)):
    _web_caller(request)
    response.headers["Cache-Control"] = "no-store"
    try:
        return _call(provider_logos.store_logo, await file.read(provider_logos.MAX_LOGO_BYTES + 1))
    finally:
        await file.close()


@router.post("/logos/from-path", response_model=ProviderLogo, responses=ERROR_RESPONSES, openapi_extra={"x-allowed-channels": ["web"]})
def import_logo(payload: ProviderLogoPathRequest, request: Request, response: Response):
    _web_caller(request)
    response.headers["Cache-Control"] = "no-store"
    return _call(provider_logos.import_logo_path, payload.path)


@router.get("/logos/{identifier}", response_class=FileResponse, responses=ERROR_RESPONSES, openapi_extra={"x-allowed-channels": ["web"]})
def provider_logo(identifier: str, request: Request):
    _web_caller(request)
    path = _call(provider_logos.logo_path, identifier)
    return FileResponse(path, headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600"})


@router.put("/{identifier}", response_model=ProvidersDocument, responses=ERROR_RESPONSES, openapi_extra={"x-allowed-channels": ["web"]})
def update_provider(identifier: str, payload: ProviderUpdateRequest, request: Request, response: Response):
    caller = _web_caller(request)
    response.headers["Cache-Control"] = "no-store"
    return _call(providers.update_provider, identifier, payload.values, payload.expected_revision, caller)


@router.post("/{identifier}/select", response_model=ProvidersDocument, responses=ERROR_RESPONSES, openapi_extra={"x-allowed-channels": ["web"]})
def select_provider(identifier: str, payload: ProviderSelectRequest, request: Request, response: Response):
    caller = _web_caller(request)
    response.headers["Cache-Control"] = "no-store"
    return _call(providers.select_provider, identifier, payload.task, payload.expected_revision, caller)


@router.post("/{identifier}/duplicate", response_model=ProvidersDocument, responses=ERROR_RESPONSES, openapi_extra={"x-allowed-channels": ["web"]})
def duplicate_provider(identifier: str, payload: ProviderDuplicateRequest, request: Request, response: Response):
    caller = _web_caller(request)
    response.headers["Cache-Control"] = "no-store"
    return _call(providers.duplicate_provider, identifier, payload.name, payload.expected_revision, caller)
