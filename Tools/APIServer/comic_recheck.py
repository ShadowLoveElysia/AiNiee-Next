"""Offline preflight for a managed manga OCR reader. No project data enters the probe."""

import base64
import io
import json
import os
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

from ModuleFolders.Media import gguf_runtime
from ModuleFolders.Media.gguf_backend import GgufLoadTimeout, GgufTranslator
from ModuleFolders.Media.modelscope_download import verified
from ModuleFolders.Media.preferences import read_preferences
from ModuleFolders.Service.TaskRuntime.processes import owned_port_ready

MODEL = "Qwen3-VL-8B-Instruct-Q4_K_M"
_DIRECTORY = "Qwen3-VL-8B-Instruct-GGUF"
_CONTEXT = 4096
_FILES = (
    (
        "Qwen3VL-8B-Instruct-Q4_K_M.gguf",
        5027784800,
        "67d1659bfe71b89d50b45a4ad1a9e5b997e5bb16ce5da66a6a6167abd569e9e2",
    ),
    (
        "mmproj-Qwen3VL-8B-Instruct-F16.gguf",
        1159029824,
        "ca524100ebf825c9a870db1c580d03879e0da0ab2541697e2458e64891cf9d38",
    ),
)
IDENTITY = (
    "f982a07559d4a2f6c8744d840bf6fccab30eea96",
    _FILES,
    gguf_runtime.TAG,
    _CONTEXT,
)
_BUSY = threading.Lock()


class _Unavailable(Exception):
    pass


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise _Unavailable("protocol")


def _weights(checkpoint):
    home = os.environ.get("AINIEE_MANGA_HOME")
    managed = Path(home) / "models" if home else None
    root = (
        managed
        if managed and (managed / _DIRECTORY).is_dir()
        else Path(read_preferences()["model_root"]).expanduser()
    )
    if not root.is_absolute() or str(root).startswith(("\\\\", "//")):
        raise _Unavailable("model_missing")
    folder = root.resolve() / _DIRECTORY
    files = []
    for (name, size, _), role in zip(_FILES, ("model", "projector"), strict=True):
        path = folder / name
        if not path.is_file():
            raise _Unavailable(role + "_missing")
        if path.resolve() != path or path.stat().st_size != size:
            raise _Unavailable(role + "_invalid")
        files.append(path)
    for path, (_, size, sha), role in zip(
        files, _FILES, ("model", "projector"), strict=True
    ):
        if not verified(path, size, sha, checkpoint=checkpoint):
            raise _Unavailable(role + "_invalid")
    return files


def _check_server(server, backend):
    directory = gguf_runtime.backend_directory(backend)
    marker = directory / "VERIFIED.json"
    if (
        not server.is_file()
        or server.resolve() != server
        or not server.is_relative_to(directory)
        or marker.resolve() != marker
        or not marker.is_file()
        or marker.stat().st_size > 16384
    ):
        raise _Unavailable("runtime_invalid")
    data = json.loads(marker.read_bytes())
    assets = [list(item) for item in gguf_runtime.runtime_assets(backend)]
    if (
        not isinstance(data, dict)
        or data.get("tag") != gguf_runtime.TAG
        or data.get("backend", "cuda") != backend
        or data.get("assets") != assets
    ):
        raise _Unavailable("runtime_invalid")


def _template():
    from PIL import Image

    content = []
    for color in ("white", "black"):
        with Image.new("RGB", (48, 48), color) as image, io.BytesIO() as buffer:
            image.save(buffer, "PNG")
            url = "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode(
                "ascii"
            )
        content.append({"type": "image_url", "image_url": {"url": url}})
    content.append({"type": "text", "text": "test"})
    return {"messages": [{"role": "user", "content": content}]}


class _VisionProbe(GgufTranslator):
    def _request(self, path, body=None, timeout=5):
        if path == "/health":
            # No bearer is sent until the OS confirms ownership of the new listener.
            return self._http.open(self._url + path, timeout=timeout)
        return super()._request(path, body, timeout)

    def _server_options(self, server, env):
        _check_server(server, self.backend)
        self._http = urllib.request.build_opener(
            urllib.request.ProxyHandler({}), _NoRedirect()
        )
        clean = {
            k: v
            for k, v in env.items()
            if k.upper()
            in {
                "SYSTEMROOT",
                "WINDIR",
                "PATH",
                "HOME",
                "USERPROFILE",
                "LOCALAPPDATA",
                "APPDATA",
                "TMP",
                "TEMP",
                "TMPDIR",
                "LANG",
                "CUDA_VISIBLE_DEVICES",
                "CUDA_PATH",
                "LD_LIBRARY_PATH",
            }
        }
        clean.update(LLAMA_API_KEY=self._key, HF_HUB_OFFLINE="1")
        return [
            "--offline",
            "--no-webui",
            "--no-cache-prompt",
            "--no-warmup",
            "--image-max-tokens",
            "1024",
        ], clean

    def _read(self, path, body=None):
        with self._request(path, body, timeout=5) as response:
            raw = response.read(1024 * 1024 + 1)
            if response.status != 200 or len(raw) > 1024 * 1024:
                raise _Unavailable("protocol")
            try:
                data = json.loads(raw)
            except (ValueError, RecursionError):
                raise _Unavailable("protocol") from None
        if not isinstance(data, dict) or "error" in data:
            raise _Unavailable("protocol")
        return data

    def validate(self, model):
        address = urlsplit(self._url)
        if (
            address.scheme != "http"
            or address.hostname != "127.0.0.1"
            or not address.port
            or self._url != f"http://127.0.0.1:{address.port}"
            or self._process.poll() is not None
            or not owned_port_ready(self._process, address.port, host=address.hostname)
        ):
            raise _Unavailable("protocol")
        # The server must reject unauthenticated clients before it can receive even synthetic data.
        try:
            with self._http.open(self._url + "/v1/models", timeout=5):
                raise _Unavailable("protocol")
        except urllib.error.HTTPError as exc:
            exc.close()
            if exc.code != 401:
                raise _Unavailable("protocol") from None
        props = self._read("/props")
        models = self._read("/v1/models").get("data")
        if (
            not isinstance(models, list)
            or len(models) != 1
            or not isinstance(models[0], dict)
            or models[0].get("id") not in (model.name, str(model), model.as_posix())
            or not isinstance(props.get("model_path"), str)
            or Path(props["model_path"]) != model
        ):
            raise _Unavailable("protocol")
        settings = props.get("default_generation_settings")
        context = settings.get("n_ctx") if isinstance(settings, dict) else None
        if (
            type(context) is not int
            or context < _CONTEXT
            or type(props.get("total_slots")) is not int
            or props["total_slots"] != 1
        ):
            raise _Unavailable("context")
        modalities, marker = props.get("modalities"), props.get("media_marker")
        if (
            not isinstance(modalities, dict)
            or modalities.get("vision") is not True
            or not isinstance(marker, str)
            or not marker
        ):
            raise _Unavailable("multimodal")
        prompt = self._read("/apply-template", _template()).get("prompt")
        if (
            not isinstance(prompt, str)
            or prompt.count(marker) != 2
            or self._process.poll() is not None
        ):
            raise _Unavailable("multimodal")
        return {"status": "local_ready", "backend": self.backend, "context": context}


def probe(checkpoint):
    """Check the pinned pair once per eligible job, then release only this subprocess."""
    if not _BUSY.acquire(blocking=False):
        return {"status": "busy"}
    try:
        checkpoint()
        model, projector = _weights(checkpoint)
        device = os.environ.get("AINIEE_MANGA_DEVICE", "auto")
        if device == "auto":
            device = "metal" if sys.platform == "darwin" else "cpu"
        if device == "cuda":
            device = "cuda:0"
        if device not in ("cpu", "cuda:0", "metal"):
            raise _Unavailable("runtime_invalid")
        checkpoint()
        engine = _VisionProbe(
            model,
            family="qwen3vl",
            model_name=MODEL,
            projector=projector,
            device=device,
            context_size=_CONTEXT,
            cache_ram_mib=0,
            startup_check=checkpoint,
        )
        try:
            checkpoint()
            return engine.validate(model)
        finally:
            engine.close()
    except _Unavailable as exc:
        return {"status": str(exc)}
    except (TimeoutError, subprocess.TimeoutExpired, GgufLoadTimeout):
        return {"status": "timeout"}
    except (
        ImportError,
        OSError,
        RuntimeError,
        MemoryError,
        ValueError,
        TypeError,
        KeyError,
        AssertionError,
    ):
        return {"status": "runtime_unavailable"}
    finally:
        _BUSY.release()
