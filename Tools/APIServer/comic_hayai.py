"""Optional, pinned CPU OCR components kept outside the application environment."""

import hashlib
import shutil
import subprocess
import sys
from pathlib import Path
from threading import Lock
from urllib.parse import urljoin, urlsplit
from zipfile import BadZipFile, ZipFile

import requests

from ModuleFolders.Infrastructure.DownloadProgress import stream_response
from ModuleFolders.Service.TaskRuntime.jobs import CancelledJob, CommittedResult, JobFailure

from ModuleFolders.Infrastructure.MangaModelCatalog import _HF, _PYPI, _WEIGHTS, _WHEELS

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
        with destination.open("rb") as stream:
            if destination.stat().st_size != size or hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                raise ValueError("Model verification failed")
        return
    raise ValueError("Too many redirects")


def present(home):
    folder = home / "hayai" / "v2.7-int8"
    return (folder / "site/hayai_onnx.py").is_file() and all(
        (folder / "model" / name).is_file() and (folder / "model" / name).stat().st_size == size
        for name, size, _ in _WEIGHTS
    )


def _check(folder, home):
    for name, size, digest in _WHEELS + _WEIGHTS:
        path = folder / ("site" if name.endswith(".whl") else "model") / Path(name).name
        with path.open("rb") as f:
            if path.stat().st_size != size or hashlib.file_digest(f, "sha256").hexdigest() != digest:
                raise ValueError("Hayai checksum mismatch")
    with ZipFile(folder / "site" / Path(_WHEELS[0][0]).name) as bundle:
        if bundle.read("hayai_ocr/onnx.py") != (folder / "site/hayai_onnx.py").read_bytes():
            raise ValueError("Hayai adapter mismatch")
    code = """
import sys
from pathlib import Path
sys.path.insert(0,sys.argv[2])
from PIL import Image
p = Path(sys.argv[1])
sys.path.insert(0,str(p/'site'))
sys.path.extend(str(w) for w in (p/'site').glob('*.whl') if not w.name.startswith('hayai_ocr-'))
from hayai_onnx import HayaiONNXPipeline
runner = HayaiONNXPipeline(model_dir=str(p/'model'), precision='int8', providers=['CPUExecutionProvider'])
if not isinstance(runner.ocr(Image.new('RGB',(64,64),'white'), max_patches='auto'), str): raise ValueError('Invalid output')
"""
    subprocess.run([sys.executable, "-I", "-B", "-c", code, str(folder.resolve()), str(home / "runtimes/python")], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)


def verify(home):
    _check(home / "hayai" / "v2.7-int8", home)


def install(home: Path, cancel, report, *, offline=None, managed=False, repair=False):
    from .comic_environment import replacement
    if not _LOCK.acquire(blocking=False):
        raise JobFailure("MANGA_BUSY", "Hayai installation already in progress")
    try:
        target = home / "hayai" / "v2.7-int8"
        if (target.exists() and not repair) or target.is_symlink() or target.parent.is_symlink():
            raise JobFailure("HAYAI_EXISTS", "Hayai directory already exists")
        target.parent.mkdir(parents=True, exist_ok=True)
        total = sum(size for _, size, _ in _WHEELS + _WEIGHTS)
        completed = 0
        with replacement(home, target, cancel) as stage, requests.Session() as session:
            session.trust_env = False
            (stage / "model").mkdir(parents=True)
            (stage / "site").mkdir()
            for name, size, digest in _WHEELS + _WEIGHTS:
                if cancel.is_set():
                    raise CancelledJob()
                wheel = name.endswith(".whl")
                path = stage / ("site" if wheel else "model") / Path(name).name
                def progress(event, offset=completed, filename=path.name):
                    report({"stage": "downloading", "completed": offset + event.get("downloaded_bytes", 0),
                            "total": total, "message": filename})

                url = (_PYPI if wheel else _HF) + name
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
                _check(stage, home)
                if cancel.is_set():
                    raise CancelledJob()
            if managed and not offline:
                for _,_,digest in _WHEELS + _WEIGHTS:
                    try:
                        (home / "downloads" / (digest + ".part")).unlink(missing_ok=True)
                    except OSError:
                        # Antivirus may keep a completed cache file open. The installed model is already verified.
                        continue
        return CommittedResult({"version": "2.7-int8"})
    except (JobFailure, CancelledJob):
        raise
    except InterruptedError:
        raise CancelledJob() from None
    except (requests.RequestException, OSError, ValueError, BadZipFile, KeyError, RuntimeError, subprocess.SubprocessError):
        raise JobFailure("HAYAI_INSTALL", "Hayai download or verification failed") from None
    finally:
        _LOCK.release()
