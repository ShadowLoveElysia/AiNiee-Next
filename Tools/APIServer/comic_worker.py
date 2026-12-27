"""Local child process. Only the worker imports the downloaded extension."""

import json
from contextlib import contextmanager
import os
import socket
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from time import sleep
from urllib.parse import urlsplit
from zipfile import ZipFile

import uvicorn

FONT_FILES = {
    "ResourceHanRoundedCN-Medium.ttf": "RHR-LICENSE.txt",
    "ResourceHanRoundedCN-Bold.ttf": "RHR-LICENSE.txt",
    "LXGWWenKai-Regular.ttf": "WenKai-OFL.txt",
    "Xiaolai-Regular.ttf": "Xiaolai-OFL.txt",
    "SourceHanSerifCN-Medium.otf": "Serif-LICENSE.txt",
    "SourceHanSansCN-Medium.otf": "Sans-LICENSE.txt",
}
FONT_RESOURCES = frozenset("ainiee_manga/fonts/" + name for name in
                           (*FONT_FILES, *FONT_FILES.values(), "NOTICE.md"))


def _configure_provider(providers, version):
    vision = os.environ["AINIEE_MANGA_VISION_URL"]
    edit = os.environ["AINIEE_MANGA_EDIT_URL"]
    model = os.environ["AINIEE_MANGA_EDIT_MODEL"]
    # The original 0.4.0 wheel read module constants. Bind them before pipeline imports its cache keys.
    if version == "0.4.0" and hasattr(providers, "_ORIGIN"):
        url = urlsplit(edit)
        providers._ORIGIN = f"{url.scheme}://{url.netloc}"
        providers._VISION_URL, providers._EDIT_URL, providers._EDIT_MODEL = vision, edit, model
        providers.VISION_VERSION = f"chat/completions:transcribe-v1:{vision}"
        providers.EDIT_VERSION = f"images/edits:script-v1:{edit}:{model}"
    if (providers._VISION_URL, providers._EDIT_URL, providers._EDIT_MODEL) != (vision, edit, model):
        raise RuntimeError("The manga extension did not accept the requested endpoints")


def _wait_for_parent():
    if os.name != "nt":
        sys.stdin.buffer.read(1)
        return
    # A pending synchronous pipe read can deadlock a late NumPy DLL import on Windows.
    import _winapi
    import msvcrt

    try:
        handle = msvcrt.get_osfhandle(sys.stdin.fileno())
        while not _winapi.PeekNamedPipe(handle, 0)[0]:
            sleep(0.2)
    except BrokenPipeError:
        return


def active_hayai():
    from ainiee_manga import hayai, local_ocr

    if not local_ocr.available() or not hayai.available():
        return None
    # Workers before 0.12 expose only the INT8 reader.
    return hayai.selection().precision if hasattr(hayai, "selection") else "int8"


def active_charspot(precision):
    if not precision or os.environ.get("AINIEE_MANGA_CHARSPOT_MODE", "off") == "off":
        return "off"
    try:
        from ainiee_manga import charspot

        if charspot.available():
            return charspot.mode()
    except (ImportError, OSError, ValueError, AttributeError):
        # An optional reader that cannot load must not block primary OCR.
        os.environ["AINIEE_MANGA_CHARSPOT_MODE"] = "off"
    return "off"


def configure_recheck():
    """Only the managed host can supply the local preflight, never the project directory."""
    if os.environ.get("AINIEE_MANGA_RECHECK") != "1" or os.environ.get("AINIEE_MANGA_PRESET") != "highres":
        return False
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    try:
        from ainiee_manga import ocr_recheck
        from Tools.APIServer import comic_recheck
    except ImportError:
        return False
    finally:
        sys.path.pop(0)
    ocr_recheck.configure(comic_recheck.MODEL, comic_recheck.IDENTITY, comic_recheck.probe)
    return ocr_recheck.available()


def configure_quotes():
    """Bind the host's text writer before the worker starts serving requests."""
    if os.environ.get("AINIEE_MANGA_SUPPORTS_QUOTES") != "1":
        return False
    from ainiee_manga import chinese

    configure = getattr(chinese, "configure_quotes", None)
    if not callable(configure):
        return False
    # The isolated interpreter omits the host package. Never import code from the project's data folder.
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    try:
        from ModuleFolders.Domain.FileOutputer.JapaneseQuoteNormalizer import normalize_japanese_quotes
    finally:
        sys.path.pop(0)
    configure(normalize_japanese_quotes)
    return True


@contextmanager
def unpack_worker(archive, data, device="auto", *, hayai_home=None):
    if hayai_home is None:
        from .comic_hayai import directory as hayai_directory

        hayai_home = hayai_directory(archive.parent)
        os.environ["AINIEE_MANGA_HAYAI_PRECISION"] = "int8"
    with TemporaryDirectory(dir=archive.parent) as directory:
        with ZipFile(archive) as package:
            for name in package.namelist():
                if name in FONT_RESOURCES or (name.startswith("ainiee_manga/") and name.endswith(".py")):
                    package.extract(name, directory)
        os.environ["AINIEE_MANGA_HAYAI_HOME"] = str(hayai_home)
        os.environ.pop("AINIEE_MANGA_HAYAI_MODEL", None)
        os.environ["AINIEE_MANGA_HOME"] = str(archive.parent)
        os.environ["AINIEE_MANGA_REQUESTED_DEVICE"] = device
        os.environ["AINIEE_MANGA_DEVICE"] = device
        deps = archive.parent / "runtimes/python"
        added = deps.is_dir() and not any(p.is_symlink() or p.is_junction() for p in (deps, deps.parent))
        if added:
            sys.path.insert(0, str(deps))
        gpu = archive.parent / "runtimes/cuda-1.21.0"
        if (device != "cpu" and sys.version_info[:2] == (3, 12)
                and (gpu / "onnxruntime/__init__.py").is_file() and not any(p.is_symlink() or p.is_junction() for p in (gpu, gpu.parent))):
            sys.path.insert(0, str(gpu))
            try:
                import onnxruntime
                lib = Path(__file__).resolve().parents[2] / "Resource/MediaRuntime/Lib/site-packages/torch/lib"
                if (gpu / "nvidia").is_dir():
                    onnxruntime.preload_dlls(directory="")
                elif sys.platform == "win32" and lib.is_dir() and hasattr(onnxruntime, "preload_dlls"):
                    onnxruntime.preload_dlls(directory=str(lib))
                if "CUDAExecutionProvider" not in onnxruntime.get_available_providers():
                    os.environ["AINIEE_MANGA_DEVICE"] = "cpu"
            except (ImportError, OSError, RuntimeError):
                os.environ["AINIEE_MANGA_DEVICE"] = "cpu"
            finally:
                sys.path.remove(str(gpu))
        try:
            yield directory
        finally:
            if added:
                sys.path.remove(str(deps))


def main():
    archive, data = map(Path, sys.argv[1:])
    with unpack_worker(archive, data, os.environ.get("AINIEE_MANGA_DEVICE", "auto"),
                       hayai_home=os.environ["AINIEE_MANGA_HAYAI_HOME"]) as directory:
        sys.path.insert(0, directory)
        from ainiee_manga import __version__, providers

        quotes = configure_quotes()
        recheck = configure_recheck()
        model = os.environ.get("AINIEE_MANGA_VISION_MODEL")
        if model:
            _configure_provider(providers, __version__)
        from ainiee_manga.api import create_app
        from ainiee_manga.desk import WebExecution

        execution = None
        # Earlier workers require two image providers to construct WebExecution.
        if model or not WebExecution.model_fields["vision_model"].is_required():
            os.environ["AINIEE_MANGA_MANAGED_ROOT"] = str(Path.cwd().resolve())
            execution = WebExecution(host_root=Path.cwd(), vision_model=model)
        app = create_app(data, os.environ.pop("AINIEE_MANGA_TOKEN"), execution=execution)
        server = uvicorn.Server(uvicorn.Config(app, access_log=False, log_level="error", timeout_graceful_shutdown=2))
        with socket.socket() as channel:
            channel.bind(("127.0.0.1", 0))
            service = Thread(target=server.run, kwargs={"sockets": [channel]}, daemon=True)
            service.start()
            while not server.started:
                if not service.is_alive():
                    return 1
                sleep(0.04)
            precision = active_hayai()
            print(json.dumps({"port": channel.getsockname()[1], "ready": bool(model),
                              "hayai_precision": precision, "charspot_mode": active_charspot(precision),
                              "japanese_quotes": quotes, "ocr_recheck": recheck, "version": __version__}), flush=True)
            # Closing the control pipe also shuts down a worker whose parent has crashed.
            _wait_for_parent()
            server.should_exit = True
            service.join()
    return 0


if __name__ == "__main__":
    sys.exit(main())
