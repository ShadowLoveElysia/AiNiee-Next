"""Optional, pinned CPU OCR components kept outside the application environment."""

import hashlib
import os
import tempfile
from pathlib import Path
from threading import Lock
from urllib.parse import urljoin, urlsplit
from zipfile import BadZipFile, ZipFile

import requests

from ModuleFolders.Infrastructure.DownloadProgress import stream_response
from ModuleFolders.Service.TaskRuntime.jobs import CancelledJob, CommittedResult, JobFailure

_LOCK = Lock()
_HF = ("https://huggingface.co/JustANormalTinkerer/hayai-ocr-v2.7-supernova-onnx/"
       "resolve/22f62c732573c18a5d8cc4c19fd6caab8e93178b/")
_PYPI = "https://files.pythonhosted.org/packages/"
_WEIGHTS = (
    ("hayai_onnx_config.json", 193, "f864080a1a5e77fc904165ec8891b13200007c0b674b6d97e2c3937c3400d600"),
    ("tokenizer_config.json", 273, "9759e9764a4cd4474f6d877b63f39b5843fd270798f103f2fd4fc9b8923c3712"),
    ("tokenizer.json", 1247253, "f8a0a909c628a684fe463094614e236a8b1d3609e7770f77e7beafaf1056bf13"),
    ("pos_embedding.npy", 786560, "1f17badc2e3b79ce56ba095ea1b9b3cd1ed4edbeaffd03f9c230a5b4d803394f"),
    ("hayai_decode_int8.onnx", 87780429, "912ac589f2e537295be6a57b84dce64950a2f67b2c92125b665aea9bf543a930"),
    ("hayai_prefill_int8.onnx", 179811173, "a4c122a620742d55ecdf8d01dd5c658a91dd2be8e49472c68fb8cfdea81de65b"),
)
_WHEELS = (
    ("3a/53/8eb3e0d44f49317e09b4f657c85aaafad6a2c907358185109b5c8c212772/hayai_ocr-2.4.0-py3-none-any.whl",
     90673, "d7ca5bf8d2306500fa51ebcd7225b712b21e1d26b26b978d56cd1ad35ed23a32"),
    ("0c/29/0348de65b8cc732daa3e33e67806420b2ae89bdce2b04af740289c5c6c8c/loguru-0.7.3-py3-none-any.whl",
     61595, "31a33c10c8e1e10422bfd431aeb5d351c7cf7fa671e3c4df004162264b28220c"),
    ("e1/07/c6fe3ad3e685340704d314d765b7912993bcb8dc198f0e7a89382d37974b/win32_setctime-1.2.0-py3-none-any.whl",
     4083, "95d644c4e708aba81dc3704a116d8cbc974d70b3bdb8be1d150e36be6e9d1390"),
    ("d1/d6/3965ed04c63042e047cb6a3e6ed1a63a35087b6a609aa3a15ed8ac56c221/colorama-0.4.6-py2.py3-none-any.whl",
     25335, "4f1d9991f5acc0ca119f9d443620b77f9d6b33703e51011c16baf57afb285fc6"),
)


def _download(session, url, destination, size, digest, cancel, progress):
    for _ in range(6):
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        if (parsed.scheme != "https" or parsed.username or parsed.password or parsed.port not in (443, None)
                or not (host in {"huggingface.co", "files.pythonhosted.org"} or host.endswith((".hf.co", ".huggingface.co")))):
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


def install(home: Path, cancel, report):
    if not _LOCK.acquire(blocking=False):
        raise JobFailure("MANGA_BUSY", "Hayai installation already in progress")
    try:
        target = home / "hayai" / "v2.7-int8"
        if target.exists() or target.is_symlink() or target.parent.is_symlink():
            raise JobFailure("HAYAI_EXISTS", "Hayai directory already exists")
        target.parent.mkdir(parents=True, exist_ok=True)
        total = sum(size for _, size, _ in _WHEELS + _WEIGHTS)
        completed = 0
        with tempfile.TemporaryDirectory(dir=target.parent) as tmp, requests.Session() as session:
            session.trust_env = False
            stage = Path(tmp) / "package"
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

                _download(session, (_PYPI if wheel else _HF) + name, path, size, digest, cancel, progress)
                if path.name.startswith("hayai_ocr-"):
                    # Import only the ONNX entry point. The package root also imports PyTorch.
                    with ZipFile(path) as package:
                        (stage / "site/hayai_onnx.py").write_bytes(package.read("hayai_ocr/onnx.py"))
                completed += size
            if cancel.is_set():
                raise CancelledJob()
            os.rename(stage, target)
        return CommittedResult({"version": "2.7-int8"})
    except (JobFailure, CancelledJob):
        raise
    except InterruptedError:
        raise CancelledJob() from None
    except (requests.RequestException, OSError, ValueError, BadZipFile, KeyError, RuntimeError):
        raise JobFailure("HAYAI_INSTALL", "Hayai download or verification failed") from None
    finally:
        _LOCK.release()
