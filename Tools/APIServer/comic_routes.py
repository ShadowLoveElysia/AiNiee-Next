"""Same-origin WebUI bridge to the separately installed local manga worker."""

import re
from typing import Literal

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, StrictBool

from ModuleFolders.Service.TaskRuntime.jobs import (
    JobConflict,
    JobFailure,
    get_job_manager,
)
from Tools.APIServer.comic_runtime import runtime

router = APIRouter(prefix="/api/comic/v1", include_in_schema=False)
_ID = r"[a-zA-Z0-9_-]{1,128}"
_PROJECT = f"projects/{_ID}"
_PAGE = f"{_PROJECT}/pages/{_ID}"
_ROUTES = {
    "GET": re.compile(
        rf"health|capabilities|bootstrap|events|assets/{_ID}/(?:working|thumbnail)|"
        rf"{_PROJECT}/(?:bootstrap|events|export\.cbz|jobs/{_ID})"
    ),
    "POST": re.compile(
        rf"projects|{_PROJECT}/(?:assets|pages:batch|jobs|jobs/{_ID}:cancel)|"
        rf"{_PAGE}/candidates(?::accept)?"
    ),
    "PUT": re.compile(rf"{_PAGE}/script"),
    "PATCH": re.compile(rf"{_PAGE}/text-presence"),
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
    limit = (64 if binary else 8) * 1024 * 1024
    data = bytearray()
    async for part in request.stream():
        if len(data) + len(part) > limit:
            raise HTTPException(413, "Request too large")
        data.extend(part)
    return bytes(data)


def _local_session(request: Request):
    from Tools.APIServer import application as host

    if (not host._has_valid_web_session(request)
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


@router.get("/runtime")
def runtime_status(request: Request):
    _local_session(request)
    return runtime.status()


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
            runtime.start()
        else:
            runtime.stop()
        return runtime.status()
    except JobFailure as exc:
        raise HTTPException(409, {"code": exc.code, "message": exc.public_message}) from None
    except JobConflict:
        raise _unavailable("MANGA_BUSY", 409) from None
    except OSError:
        raise _unavailable("MANGA_START") from None


@router.api_route("/{path:path}", methods=list(_ROUTES))
async def forward(request: Request, path: str):
    if not _ROUTES[request.method].fullmatch(path):
        raise HTTPException(404, "Unknown workbench operation")
    _local_session(request)
    token, port = runtime.endpoint()
    if (len(token) < 32 or not token.isascii() or not token.isprintable() or " " in token
            or not re.fullmatch(r"[0-9]{1,5}", port) or not 1 <= int(port) <= 65535):
        raise _unavailable("MANGA_NOT_CONFIGURED")

    events = path.split("/")[-1] == "events"
    binary = path.endswith("/assets")
    content = await _body(request, binary)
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
        if events or path.endswith(("/working", "/thumbnail", "/export.cbz")):
            if events:
                safe.update({"Content-Type": "text/event-stream", "X-Accel-Buffering": "no"})
            elif path.endswith(("/working", "/thumbnail")):
                safe["Content-Type"] = "image/png"
            else:
                safe.update({"Content-Type": "application/vnd.comicbook+zip",
                             "Content-Disposition": 'attachment; filename="volume.cbz"'})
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
