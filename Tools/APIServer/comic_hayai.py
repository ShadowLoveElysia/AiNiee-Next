"""Optional, pinned Hayai recognizers kept outside the application environment."""

import shutil
import sys
from pathlib import Path
from threading import Event, Lock
from urllib.parse import urljoin, urlsplit
from zipfile import BadZipFile, ZipFile

import requests

from ModuleFolders.Infrastructure.DownloadProgress import stream_response
from ModuleFolders.Infrastructure.MangaModelCatalog import HAYAI_MODELS, _WHEELS, hayai_url
from ModuleFolders.Media.modelscope_download import verified
from ModuleFolders.Service.TaskRuntime.jobs import CancelledJob, CommittedResult, JobFailure

from . import comic_environment as environment

_LOCK = Lock()


def _download(session, url, destination, size, digest, cancel, progress):
    for _ in range(6):
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        if (parsed.scheme != "https" or parsed.username or parsed.password or parsed.port not in (443, None)
                or not (host in {"huggingface.co", "hf-mirror.com", "files.pythonhosted.org"} or host.endswith((".hf.co", ".huggingface.co")))):
            raise ValueError("Invalid model download location")
        with session.get(url, stream=True, timeout=(15, 60), allow_redirects=False) as response:
            if response.is_redirect:
                url = urljoin(url, response.headers["Location"])
                continue
            response.raise_for_status()
            stream_response(response, destination, destination.name, emit=progress, cancel=cancel, max_bytes=size)
        if not verified(destination, size, digest):
            raise ValueError("Model verification failed")
        return
    raise ValueError("Too many redirects")


def directory(home, key="hayai"):
    return home / "hayai" / f"v{HAYAI_MODELS[key].version}"


def _file(folder, name):
    return folder / ("site" if name.endswith(".whl") else "model") / Path(name).name


def present(home, key="hayai"):
    folder = directory(home, key)
    try:
        environment.guard(home, folder / "site/hayai_onnx.py")
        if not (folder / "site/hayai_onnx.py").is_file():
            return False
        for name, size, _ in HAYAI_MODELS[key].files:
            path = _file(folder, name)
            environment.guard(home, path)
            if not path.is_file() or path.stat().st_size != size:
                return False
    except (OSError, ValueError):
        return False
    return True


def verify_files(home, key="hayai", *, folder=None, cancel=None):
    """Validate the pinned graph pair and all code the reader can load before worker startup."""
    model = HAYAI_MODELS[key]
    folder = folder or directory(home, key)
    for name, size, digest in model.files:
        if cancel is not None and cancel.is_set():
            raise CancelledJob()
        path = _file(folder, name)
        environment.guard(home, path)
        if not verified(path, size, digest):
            raise ValueError("Hayai checksum mismatch")
    environment.guard(home, folder / "site/hayai_onnx.py")
    wheels = {Path(name).name for name, _, _ in model.files if name.endswith(".whl")}
    if {path.name for path in (folder / "site").glob("*.whl")} != wheels:
        raise ValueError("Unexpected Hayai dependency")
    with ZipFile(folder / "site" / Path(_WHEELS[0][0]).name) as bundle:
        if bundle.read("hayai_ocr/onnx.py") != (folder / "site/hayai_onnx.py").read_bytes():
            raise ValueError("Hayai adapter mismatch")


def _check(folder, home, key, cancel):
    verify_files(home, key, folder=folder, cancel=cancel)
    model = HAYAI_MODELS[key]
    code = """
import sys
from pathlib import Path
sys.path.insert(0,sys.argv[2])
from PIL import Image
p = Path(sys.argv[1])
sys.path.insert(0,str(p/'site'))
sys.path.extend(str(w) for w in (p/'site').glob('*.whl') if not w.name.startswith('hayai_ocr-'))
from hayai_onnx import HayaiONNXPipeline
runner = HayaiONNXPipeline(model_dir=str(p/'model'), precision=sys.argv[3], providers=['CPUExecutionProvider'])
patches = 512 if sys.argv[3] == 'fp32' else 'auto'
if not isinstance(runner.ocr(Image.new('RGB',(64,64),'white'), max_patches=patches), str): raise ValueError('Invalid output')
"""
    environment.run(
        [sys.executable, "-I", "-B", "-c", code, str(folder.resolve()), str(environment.site(home)), model.precision],
        cancel, f"Hayai {model.precision.upper()} 自检失败，请检查模型及基础依赖。", timeout=120,
    )


def verify(home, key="hayai", cancel=None):
    _check(directory(home, key), home, key, cancel or Event())


def install(home: Path, cancel, report, *, key="hayai", offline=None, managed=False, repair=False):
    managed = managed or offline is not None or repair or key != "hayai"
    if not _LOCK.acquire(blocking=False):
        raise JobFailure("MANGA_BUSY", "Hayai installation already in progress")
    try:
        model = HAYAI_MODELS[key]
        target = directory(home, key)
        environment.guard(home, target)
        if target.exists() and not repair:
            raise JobFailure("HAYAI_EXISTS", "Hayai directory already exists")
        total = sum(size for _, size, _ in model.files)
        completed = 0
        with environment.replacement(home, target, cancel) as stage, requests.Session() as session:
            session.trust_env = False
            (stage / "model").mkdir(parents=True)
            (stage / "site").mkdir()
            for name, size, digest in model.files:
                if cancel.is_set():
                    raise CancelledJob()
                path = _file(stage, name)

                def progress(event, offset=completed, filename=path.name):
                    report({"stage": "downloading", "completed": offset + event.get("downloaded_bytes", 0),
                            "total": total, "message": filename})

                url = hayai_url(name)
                if managed:
                    from .comic_models import transfer
                    cached = transfer(home, url, path.name, size, digest, cancel, progress, offline)
                    shutil.copyfile(cached, path)
                else:
                    _download(session, url, path, size, digest, cancel, progress)
                if path.name.startswith("hayai_ocr-"):
                    # Import only the ONNX entry point. The package root also imports PyTorch.
                    with ZipFile(path) as package:
                        (stage / "site/hayai_onnx.py").write_bytes(package.read("hayai_ocr/onnx.py"))
                completed += size
            if cancel.is_set():
                raise CancelledJob()
            if managed:
                report({"stage": "verifying", "message": key, "completed": completed, "total": total})
                _check(stage, home, key, cancel)
                if cancel.is_set():
                    raise CancelledJob()
        if managed and not offline:
            for _, _, digest in model.files:
                try:
                    (home / "downloads" / (digest + ".part")).unlink(missing_ok=True)
                except OSError:
                    # Antivirus may keep a completed cache file open. The installed model is already verified.
                    continue
        return CommittedResult({"version": model.version})
    except (JobFailure, CancelledJob):
        raise
    except InterruptedError:
        raise CancelledJob() from None
    except (requests.RequestException, OSError, ValueError, BadZipFile, KeyError, RuntimeError):
        raise JobFailure("HAYAI_INSTALL", "Hayai download or verification failed") from None
    finally:
        _LOCK.release()
