"""Same-origin WebUI bridge to the separately installed local manga worker."""

import json
import re
from typing import Literal

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from starlette.concurrency import run_in_threadpool

from ModuleFolders.Infrastructure.ApiSecurity import is_mcp_request
from ModuleFolders.Infrastructure.MangaModelCatalog import Preset, DEFAULT_PRESET
from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from ModuleFolders.Service.TaskRuntime.jobs import (
    JobConflict,
    JobFailure,
    get_job_manager,
)
from ModuleFolders.Service.TaskRuntime.local_images import ImageTooLarge, read_local_image
from Tools.APIServer.comic_runtime import runtime
from Tools.APIServer.comic_settings import ImageSettings, TranslationSetup, VisionSetup

router = APIRouter(prefix="/api/comic/v1", include_in_schema=False)
_ID = r"[a-zA-Z0-9_-]{1,128}"
_PROJECT = f"projects/{_ID}"
_PAGE = f"{_PROJECT}/pages/{_ID}"
_IMAGE_LIMIT = 64 * 1024**2
_ROUTES = {
    "GET": re.compile(
        rf"health|capabilities|bootstrap|events|assets/{_ID}/(?:working|thumbnail)|"
        rf"{_PROJECT}/(?:bootstrap|events|export\.cbz|jobs/{_ID}(?:/report|/reading\.cbz)?)"
    ),
    "POST": re.compile(
        rf"projects|{_PROJECT}/(?:assets|pages:batch|jobs|jobs:resume|jobs/{_ID}:(?:cancel|pause|terminate))|"
        rf"{_PAGE}/(?:candidates(?::accept)?|ocr|region-ocr|preview|compose|detect|mask|inpaint)"
    ),
    "PUT": re.compile(rf"{_PAGE}/script"),
    "PATCH": re.compile(rf"{_PROJECT}/languages|{_PAGE}/text-presence"),
}


def _unavailable(code: str, status: int = 503):
    return HTTPException(status, {"code": code, "message": "Manga worker unavailable"})


class _ForwardStream(StreamingResponse):
    def __init__(self, client, response, headers):
        self.client = client
        self.response = response
        super().__init__(self._chunks(), headers=headers)

    async def _chunks(self):
        try:
            async for chunk in self.response.aiter_bytes():
                yield chunk
        except (httpx.RemoteProtocolError, httpx.ReadError):
            # Stopping a worker closes its event streams. Never silently truncate an image or export.
            if not self.headers.get("content-type", "").startswith("text/event-stream"):
                raise

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            await self.response.aclose()
            await self.client.aclose()


async def _body(request, binary):
    if request.method == "GET":
        return None
    limit = _IMAGE_LIMIT if binary else 8 * 1024**2
    data = bytearray()
    async for part in request.stream():
        if len(data) + len(part) > limit:
            raise HTTPException(413, "Request too large")
        data.extend(part)
    return bytes(data)


def _local_session(request: Request):
    from Tools.APIServer import application as host

    if (is_mcp_request(request) or not host._has_valid_web_session(request)
            or not request.client or not host._is_loopback_bind_host(request.client.host)
            or not host._is_loopback_bind_host(host._request_bind_host(request))):
        raise _unavailable("MANGA_LOCAL_ONLY", 403)
    if request.method != "GET":
        origin = host._normalise_origin(request.headers.get("origin", ""))
        if not origin or origin != host._request_public_origin(request):
            raise HTTPException(403, "Expected a same-origin operation")


class RuntimeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmed: StrictBool
    channel: Literal["stable", "beta", "dev"]
    source: Literal["github", "cnb"]
    preset: Preset = DEFAULT_PRESET
    device: Literal["auto", "cpu"] = "auto"


@router.get("/runtime")
def runtime_status(request: Request):
    _local_session(request)
    return runtime.status()


@router.get("/runtime/translation")
def translation_options(request: Request):
    _local_session(request)
    try:
        settings = ImageSettings(runtime.status())
        return JSONResponse(settings.options, headers={"Cache-Control": "no-store"})
    except JobFailure as exc:
        raise _unavailable(exc.code, 409) from None
    except (OSError, ValueError):
        raise _unavailable("MANGA_PROVIDER", 409) from None


@router.post("/runtime/translation")
def configure_translation(request: Request, body: TranslationSetup):
    from Tools.APIServer import application as host

    _local_session(request)
    if not body.confirmed:
        raise HTTPException(403, "Confirmation required")
    try:
        runtime.enable_translation(body, host._caller_context(request))
        return runtime.status()
    except JobFailure as exc:
        raise HTTPException(409, {"code": exc.code, "message": exc.public_message}) from None
    except (profiles.ConfigConflictError, ValueError):
        raise _unavailable("MANGA_PROVIDER", 409) from None
    except OSError:
        raise _unavailable("MANGA_START") from None


class HayaiInstall(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmed: StrictBool


class ModelInstall(HayaiInstall):
    source: Literal["upstream", "mirror", "offline"] = "mirror"
    name: Literal[
        "light", "recommended", "quality", "highres", "hayai", "ctd", "bubble-seg", "lama", "cuda", "koharu_layout_highres"
    ]


@router.get("/runtime/models")
def model_inventory(request: Request):
    from .comic_models import inventory
    _local_session(request)
    state = runtime.status()
    return {
        **inventory(runtime.home),
        "active_preset": state["preset"] if state["running"] else None,
        "active_device": state["device"] if state["running"] else None,
        "external": state["external"],
    }


@router.get("/runtime/hardware")
def model_hardware(request: Request):
    from .comic_models import hardware

    _local_session(request)
    return hardware(runtime.home)


@router.post("/runtime/models")
def install_models(request: Request, body: ModelInstall):
    from .comic_models import install
    _local_session(request)
    if not body.confirmed or runtime.external():
        raise HTTPException(403, "Local installation requires confirmation")
    try:
        return get_job_manager().start(
            "manga_models", lambda cancel, report: install(runtime.home, body.name, cancel, report, source=body.source),
            with_progress=True,
        )
    except JobConflict:
        raise _unavailable("MANGA_BUSY", 409) from None


@router.post("/runtime/hayai")
def install_hayai(request: Request, body: HayaiInstall):
    from Tools.APIServer.comic_models import install

    _local_session(request)
    if not body.confirmed or runtime.external():
        raise HTTPException(403, "Local installation requires confirmation")
    try:
        return get_job_manager().start(
            "manga_hayai", lambda cancel, report: install(runtime.home, "hayai", cancel, report), with_progress=True,
        )
    except JobConflict:
        raise _unavailable("MANGA_BUSY", 409) from None


@router.post("/runtime/{action}")
def runtime_action(request: Request, action: Literal["install", "start", "stop"], body: RuntimeRequest):
    _local_session(request)
    if not body.confirmed:
        raise HTTPException(403, "Confirmation required")
    try:
        if action == "install":
            return get_job_manager().start(
                "manga_install", lambda cancel, report: runtime.install(body.channel, body.source, cancel, report),
                with_progress=True,
            )
        if runtime.external():
            raise _unavailable("MANGA_EXTERNAL", 409)
        if action == "start":
            runtime.start(preset=body.preset, device=body.device)
        else:
            runtime.stop()
        return runtime.status()
    except JobFailure as exc:
        raise HTTPException(409, {"code": exc.code, "message": exc.public_message}) from None
    except JobConflict:
        raise _unavailable("MANGA_BUSY", 409) from None
    except OSError:
        raise _unavailable("MANGA_START") from None


class ImageSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    path: str = Field(min_length=1, max_length=32767)


@router.post("/projects/{project_id}/assets/from-path")
async def import_image(request: Request, project_id: str, body: ImageSelection):
    _local_session(request)
    if not re.fullmatch(_ID, project_id):
        raise HTTPException(404, "Unknown project")
    try:
        image = await run_in_threadpool(read_local_image, body.path, {".png", ".jpg", ".jpeg", ".webp"}, _IMAGE_LIMIT)
        if not image:
            raise ValueError("Empty file")
    except ImageTooLarge:
        raise HTTPException(413, {"code": "MANGA_IMAGE_LIMIT", "message": "Image exceeds size limit"}) from None
    except (OSError, ValueError, RuntimeError):
        raise HTTPException(422, {"code": "MANGA_IMAGE_PATH", "message": "Select a local image"}) from None
    return await _forward(request, f"projects/{project_id}/assets", image)


@router.api_route("/{path:path}", methods=list(_ROUTES))
async def forward(request: Request, path: str):
    if not _ROUTES[request.method].fullmatch(path):
        raise HTTPException(404, "Unknown workbench operation")
    _local_session(request)
    return await _forward(request, path)


def _prepare_job(content: bytes) -> bytes:
    try:
        body = json.loads(content)
    except (ValueError, RecursionError):
        raise HTTPException(422, "Invalid job request") from None
    if not isinstance(body, dict) or "vision_service" in body:
        raise HTTPException(422, "Invalid job request")
    if body.get("traditional") is None or body.get("allow_cloud") is not True:
        return content
    try:
        settings = ImageSettings(runtime.status())
    except (JobFailure, OSError, ValueError):
        raise _unavailable("MANGA_PROVIDER", 409) from None
    if not settings.options["text_model"] or body.pop("text_revision", None) != settings.revision:
        raise _unavailable("MANGA_PROVIDER", 409)
    if body.get("allow_images") is True:
        try:
            body["vision_service"] = settings.recognition(VisionSetup.model_validate(body.pop("vision", None)))
        except JobFailure as exc:
            raise _unavailable(exc.code, 409) from None
        except ValueError:
            raise _unavailable("MANGA_PROVIDER", 422) from None
    return json.dumps(body).encode()


async def _forward(request: Request, path: str, image: bytes | None = None):
    submitting = request.method == "POST" and path.endswith(("/jobs", "/jobs:resume"))
    if submitting:
        if not await run_in_threadpool(runtime.matches_profile):
            raise _unavailable("MANGA_PROFILE_CHANGED", 409)
    token, port = runtime.endpoint()
    if (len(token) < 32 or not token.isascii() or not token.isprintable() or " " in token
            or not re.fullmatch(r"[0-9]{1,5}", port) or not 1 <= int(port) <= 65535):
        raise _unavailable("MANGA_NOT_CONFIGURED")

    events = path.split("/")[-1] == "events"
    binary = path.endswith("/assets")
    content = image if image is not None else await _body(request, binary)
    if submitting and not runtime.external():
        content = await run_in_threadpool(_prepare_job, content)
    headers = {"Authorization": f"Bearer {token}", "Accept-Encoding": "identity"}
    if content:
        headers["Content-Type"] = "application/octet-stream" if binary else "application/json"
    if events:
        after = request.headers.get("last-event-id") or request.query_params.get("after", "")
        if after and not re.fullmatch(r"[a-zA-Z0-9_:-]{1,320}", after):
            raise HTTPException(422, "Invalid event cursor")
        if after:
            headers["Last-Event-ID"] = after

    client = httpx.AsyncClient(timeout=httpx.Timeout(45 if events else 180, connect=3),
                               trust_env=False, follow_redirects=False)
    streaming = False
    try:
        outgoing = client.build_request(request.method, f"http://127.0.0.1:{port}/v1/{path}",
                                        content=content, headers=headers)
        response = await client.send(outgoing, stream=True)
        if response.status_code == 401:
            raise _unavailable("MANGA_AUTH")
        if response.is_redirect or response.status_code >= 500:
            raise _unavailable("MANGA_UNAVAILABLE", 502)
        safe = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
        if response.is_error:
            await response.aread()
            error = response.json()
            return JSONResponse({"detail": {"code": error["code"], "message": error["message"]}},
                                status_code=response.status_code, headers=safe)
        if events or path.endswith(("/working", "/thumbnail", "/export.cbz", "/reading.cbz")):
            if events:
                safe.update({"Content-Type": "text/event-stream", "X-Accel-Buffering": "no"})
            elif path.endswith(("/working", "/thumbnail")):
                safe["Content-Type"] = "image/png"
            else:
                filename = "reading.cbz" if path.endswith("/reading.cbz") else "volume.cbz"
                safe.update({"Content-Type": "application/vnd.comicbook+zip",
                             "Content-Disposition": f'attachment; filename="{filename}"'})
            result = _ForwardStream(client, response, safe)
            streaming = True
            return result
        await response.aread()
        return JSONResponse(response.json(), status_code=response.status_code, headers=safe)
    except (httpx.HTTPError, ValueError, TypeError, KeyError):
        raise _unavailable("MANGA_UNAVAILABLE") from None
    finally:
        if not streaming:
            await client.aclose()
