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
from ModuleFolders.Infrastructure.MangaModelCatalog import CHARSPOT, CharSpotMode, Preset, DEFAULT_PRESET, HAYAI_FP32
from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from ModuleFolders.Service.TaskRuntime.jobs import (
    JobConflict,
    JobFailure,
    get_job_manager,
)
from ModuleFolders.Service.TaskRuntime.local_images import ImageTooLarge, read_local_image
from Tools.APIServer.comic_runtime import runtime
from Tools.APIServer.comic_settings import ImageSettings, RecheckPlan, TranslationSetup, VisionSetup, japanese_quotes

router = APIRouter(prefix="/api/comic/v1", include_in_schema=False)
_ID = r"[a-zA-Z0-9_-]{1,128}"
_PROJECT = f"projects/{_ID}"
_PAGE = f"{_PROJECT}/pages/{_ID}"
_IMAGE_LIMIT = 64 * 1024**2
_ROUTES = {
    "GET": re.compile(
        rf"health|capabilities|bootstrap|events|assets/{_ID}/(?:working|thumbnail)|"
        rf"{_PROJECT}/(?:bootstrap|events|language|pages/{_ID}/(?:transcript|ocr-review)|export\.cbz|jobs/{_ID}(?:/report|/reading\.cbz|/original/{_ID})?)"
    ),
    "POST": re.compile(
        rf"projects|{_PROJECT}/(?:assets|pages:batch|jobs|jobs:resume|jobs/{_ID}/apply/{_ID}|jobs/{_ID}:(?:cancel|pause|terminate))|"
        rf"{_PROJECT}/history:(?:undo|redo)|"
        rf"{_PAGE}/(?:candidates(?::accept)?|ocr|ocr-review|region-ocr|preview|compose|detect|mask|inpaint)"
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


class LanguagePreferences(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    cloud: bool = False
    stage: Literal["run", "ocr", "translate", "bilingual", "review", "compare", "audit", "fix", "extract", "render"] = "ocr"
    ocr: Literal["auto", "rapidocr", "hayai", "cloud_ocr", "vision"] = "auto"
    ocr_api: str | None = Field(default=None, max_length=200)
    ocr_fallback: bool = False
    text_api: str | None = Field(default=None, max_length=200)
    review_api: str | None = Field(default=None, max_length=200)
    visual_api: str | None = Field(default=None, max_length=200)
    rules_profile: str | None = Field(default=None, max_length=200)
    glossary: bool | None = None
    consistency: bool = True
    rag: bool | None = None
    tools: bool | None = None
    budget: int = Field(default=0, ge=0, le=100000)
    review: bool = False
    visual: bool = False


@router.get("/runtime/language-preferences")
def language_preferences(request: Request):
    _local_session(request)
    path = runtime.home / "language-preferences.json"
    try:
        if not path.is_file():
            return {}
        return LanguagePreferences.model_validate(profiles.load_json_file(str(path))).model_dump(exclude_none=True)
    except (OSError, ValueError):
        raise _unavailable("MANGA_PREFERENCES", 500) from None


@router.put("/runtime/language-preferences")
def save_language_preferences(request: Request, body: LanguagePreferences):
    _local_session(request)
    path = runtime.home / "language-preferences.json"
    try:
        with profiles.config_transaction():
            profiles.atomic_write_json(str(path), body.model_dump(exclude_none=True))
    except OSError:
        raise _unavailable("MANGA_PREFERENCES", 500) from None
    return {"saved": True}


class RuntimeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmed: StrictBool
    channel: Literal["stable", "beta", "dev"]
    source: Literal["github", "cnb"]
    preset: Preset = DEFAULT_PRESET
    device: Literal["auto", "cpu", "cuda"] = "auto"
    hayai_precision: Literal["int8", "fp32"] = "int8"
    charspot_mode: CharSpotMode = "off"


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
    action: Literal["install", "verify", "repair", "remove"] = "install"
    source: Literal["upstream", "mirror", "offline"] = "mirror"
    name: Literal[
        "light", "recommended", "quality", "highres", "hayai", HAYAI_FP32, "ctd", "bubble-seg", "lama", "cuda",
        "koharu_layout_highres", "ppocr-v6-det", "dependencies", "gpu", CHARSPOT,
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
        "hayai_fp32": state["hayai_fp32"],
        "hayai_fp32_minimum": state["hayai_fp32_minimum"],
        "active_hayai": state["active_hayai"],
        "charspot": state["charspot"],
        "charspot_minimum": state["charspot_minimum"],
        "charspot_mode": state["charspot_mode"],
        "charspot_fallback": state["charspot_fallback"],
        "external": state["external"],
        "running": state["running"],
    }


@router.get("/runtime/hardware")
def model_hardware(request: Request):
    from .comic_models import hardware

    _local_session(request)
    return hardware(runtime.home)


@router.post("/runtime/models")
def install_models(request: Request, body: ModelInstall):
    _local_session(request)
    if not body.confirmed or runtime.external():
        raise HTTPException(403, "Local installation requires confirmation")
    try:
        return get_job_manager().start(
            "manga_models", lambda cancel, report: runtime.manage_models(body, cancel, report),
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
def runtime_action(request: Request, action: Literal["install", "verify", "start", "stop"], body: RuntimeRequest):
    _local_session(request)
    if not body.confirmed:
        raise HTTPException(403, "Confirmation required")
    try:
        if action == "verify":
            return get_job_manager().start("manga_verify", lambda cancel: runtime.verify())
        if action == "install":
            return get_job_manager().start(
                "manga_install", lambda cancel, report: runtime.install(body.channel, body.source, cancel, report),
                with_progress=True,
            )
        if runtime.external():
            raise _unavailable("MANGA_EXTERNAL", 409)
        if action == "start":
            runtime.start(preset=body.preset, device=body.device, hayai_precision=body.hayai_precision,
                          charspot_mode=body.charspot_mode)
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


def _request_object(content: bytes) -> dict:
    try:
        body = json.loads(content)
    except (ValueError, RecursionError):
        raise HTTPException(422, "Invalid job request") from None
    if not isinstance(body, dict):
        raise HTTPException(422, "Invalid job request")
    return body


def _bind_quotes(target: dict, settings=None):
    lettering = target.get("lettering")
    if lettering is None:
        lettering = target["lettering"] = {}
    if not isinstance(lettering, dict):
        raise HTTPException(422, "Invalid lettering options")
    try:
        lettering["japanese_quotes"] = settings.japanese_quotes if settings is not None else japanese_quotes()
    except (JobFailure, OSError, ValueError):
        raise _unavailable("MANGA_PREFERENCES", 500) from None


def _prepare_layers(content: bytes) -> bytes:
    body = _request_object(content)
    _bind_quotes(body)
    return json.dumps(body).encode()


def _check_recheck(body, language):
    if "ocr_recheck" not in body:
        if "allow_recheck" in body:
            raise HTTPException(422, "Missing OCR preflight settings")
        return None, None
    mode = body.get("traditional") or {}
    if (mode.get("ocr") not in ("rapidocr", "hayai") or language.get("stage", "run") not in ("run", "ocr")
            or body.get("action", "run") not in ("run", "replan") or "vision" in body
            or (language.get("ocr_api") and language.get("ocr_fallback") is not True)
            or any(body.get(key) for key in ("reviewed", "mark_id", "region_id", "queue"))
            or (not body.get("job_id") and body.get("max_calls") is None)):
        raise HTTPException(422, "Invalid OCR preflight scope")
    try:
        plan = RecheckPlan.model_validate(body["ocr_recheck"])
        state = runtime.status()
        supported = state.get("running") and not state.get("external") and state.get("ocr_recheck")
        plan.check(preset=state["preset"], supported=supported,
                   confirmed=body.get("allow_recheck"), total=body.get("max_calls"),
                   cloud=body.get("allow_cloud"), images=body.get("allow_images"))
    except JobFailure as exc:
        raise _unavailable(exc.code, 403) from None
    except ValueError:
        raise HTTPException(422, "Invalid OCR preflight settings") from None
    except OSError:
        raise _unavailable("RECHECK_DISABLED") from None
    return plan, state


def _prepare_job(content: bytes, *, quotes=False) -> bytes:
    body = _request_object(content)
    if any(k in body for k in ("vision_service", "visual_service", "recheck_service", "recheck_target")):
        raise HTTPException(422, "Invalid job request")
    plan=body.get("language") or {}
    if not isinstance(plan,dict) or (body.get("traditional") is not None and not isinstance(body["traditional"],dict)):
        raise HTTPException(422,"Invalid language plan")
    recheck, state = _check_recheck(body, plan)
    remote_preflight = recheck and recheck.provider == "cloud"
    fallback = plan.get("ocr_fallback") is True
    resolving = body.get("decision") == "skip" and not body.get("allow_cloud") and not body.get("allow_images")
    if fallback and not resolving and (
        not isinstance(body.get("traditional"), dict)
        or body["traditional"].get("ocr") not in ("rapidocr", "hayai")
        or plan.get("stage", "run") not in ("run", "ocr")
        or not plan.get("ocr_api")
        or body.get("allow_cloud") is not True
        or body.get("allow_images") is not True
    ):
        raise HTTPException(422, "Visual OCR fallback requires local OCR, a preset and image consent")
    stage = plan.get("stage", "run")
    lettering = (quotes and isinstance(body.get("traditional"), dict)
                 and stage in ("run", "render", "bilingual") and body.get("action") not in ("region", "mark"))
    if body.get("allow_cloud") is not True or (body.get("traditional") is None and not plan):
        if lettering:
            _bind_quotes(body["traditional"])
            return json.dumps(body).encode()
        return content
    try:
        state = state or runtime.status()
        settings = ImageSettings(state)
    except (JobFailure, OSError, ValueError):
        raise _unavailable("MANGA_PROVIDER", 409) from None
    if fallback and state["preset"] == "light":
        raise HTTPException(422, "Visual OCR fallback requires the recommended, quality or HighRes preset")
    requires_text=stage not in ("bilingual","review","ocr","audit","render")
    if (requires_text and not (plan.get("text_api") or settings.options["text_model"])) or body.pop("text_revision", None) != settings.revision:
        raise _unavailable("MANGA_PROVIDER", 409)
    if lettering:
        _bind_quotes(body["traditional"], settings)
    if body.get("allow_images") is True:
        try:
            if remote_preflight:
                body["recheck_service"] = recheck.service_identity(settings)
            if plan.get("visual_api"):
                body["visual_service"]=settings.vision_preset(plan["visual_api"])
            if plan.get("ocr_api") and (
                fallback or not body.get("traditional") or body["traditional"].get("ocr") in ("vision", "cloud_ocr")
            ):
                body["vision_service"]=settings.vision_preset(plan["ocr_api"])
                body.pop("vision",None)
            elif not remote_preflight and body.get("traditional") and (not body.get("visual_service") or body.get("vision")):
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
        # Recovery must preserve the original job snapshot even if the profile was edited meanwhile.
        quotes = path.endswith("/jobs") and runtime.quotes_available()
        content = await run_in_threadpool(_prepare_job, content, quotes=quotes)
    elif submitting and _request_object(content).keys() & {"ocr_recheck", "allow_recheck", "recheck_service", "recheck_target"}:
        raise _unavailable("RECHECK_DISABLED", 403)
    elif request.method == "POST" and path.endswith(("/preview", "/compose")) and runtime.quotes_available():
        content = await run_in_threadpool(_prepare_layers, content)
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
