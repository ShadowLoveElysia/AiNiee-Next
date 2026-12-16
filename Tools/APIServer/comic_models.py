"""Model inventory and verified, resumable, side-by-side ONNX installations."""

import json
import shutil
import sys
import tempfile
from dataclasses import asdict
from pathlib import Path
from contextvars import ContextVar
from threading import Lock
from urllib.parse import urljoin, urlsplit

import requests

from ModuleFolders.Infrastructure.DownloadProgress import DownloadProgress
from ModuleFolders.Media.modelscope_download import verified
from ModuleFolders.Service.TaskRuntime.jobs import CancelledJob, CommittedResult, JobFailure
from ModuleFolders.Infrastructure.MangaModelCatalog import BUNDLES, WEIGHTS
from . import comic_hayai


_LOCK = Lock()
_SOURCE = ContextVar("manga_source", default="upstream")


def inventory(home):
    models = []
    for key, w in WEIGHTS.items():
        root = home / "models" / key
        path = root / w.sha256 / w.name
        active = root / "active.json"
        installed = (
            active.is_file()
            and path.is_file()
            and path.stat().st_size == w.size
            and active.read_bytes() == _receipt(w)
        )
        models.append(dict(name=key, size=w.size, installed=installed))
    models.append(
        dict(
            name="hayai",
            size=sum(n for _, n, _ in comic_hayai._WHEELS + comic_hayai._WEIGHTS),
            installed=comic_hayai.present(home),
        )
    )
    from .comic_cuda import compatible, CUDA_WHEELS

    if compatible():
        models.append(
            dict(
                name="cuda",
                size=CUDA_WHEELS[sys.platform][1],
                installed=(home / "runtimes/cuda-1.21.0/onnxruntime").is_dir(),
            )
        )
    return {"models": models, "bundles": BUNDLES}


def _receipt(w):
    return json.dumps(asdict(w), sort_keys=True).encode()


def _fetch(session, url, partial, size, cancel, emit):
    offset = partial.stat().st_size if partial.exists() else 0
    if offset >= size:
        offset = 0
    for _ in range(6):
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        if (
            parsed.scheme != "https"
            or parsed.username
            or parsed.password
            or parsed.port not in (443, None)
            or not (
                host
                in {"huggingface.co", "files.pythonhosted.org", "hf-mirror.com", "mirrors.cloud.tencent.com"}
                or host.endswith((".hf.co", ".huggingface.co"))
            )
        ):
            raise ValueError("Untrusted model download location")
        headers = {"Accept-Encoding": "identity"}
        if offset:
            headers["Range"] = f"bytes={offset}-"
        with session.get(
            url, stream=True, headers=headers, timeout=(15, 60), allow_redirects=False
        ) as response:
            if response.is_redirect:
                url = urljoin(url, response.headers["Location"])
                continue
            response.raise_for_status()
            if response.status_code == 206:
                if response.headers.get("Content-Range") != f"bytes {offset}-{size - 1}/{size}":
                    raise ValueError("Unexpected byte range")
            elif response.status_code == 200:
                offset = 0
            else:
                raise ValueError("Unexpected model response")
            with (
                partial.open("ab" if offset else "wb") as target,
                DownloadProgress(partial.stem, size, emit=emit) as progress,
            ):
                progress.set_position("file", offset)
                for chunk in response.iter_content(1024 * 128):
                    if cancel.is_set():
                        raise CancelledJob()
                    offset += len(chunk)
                    if offset > size:
                        raise ValueError("Model exceeds declared size")
                    target.write(chunk)
                    progress.set_position("file", offset, transferred=len(chunk))
            return
    raise ValueError("Too many redirects")


def transfer(home, url, filename, size, digest, cancel, emit, offline=None):
    if cancel.is_set():
        raise CancelledJob()
    if offline:
        path = offline / filename
    else:
        cache = home / "downloads"
        cache.mkdir(parents=True, exist_ok=True)
        path = cache / (digest + ".part")
        if cache.is_symlink() or cache.is_junction() or path.is_symlink():
            raise ValueError("Unsafe cache path")
        if not verified(path, size, digest):
            with requests.Session() as session:
                session.trust_env = False
                mirror = url.replace("https://huggingface.co/", "https://hf-mirror.com/").replace(
                    "https://files.pythonhosted.org/", "https://mirrors.cloud.tencent.com/pypi/"
                )
                for attempt in range(3):
                    try:
                        source = mirror if _SOURCE.get() == "mirror" and attempt < 2 else url
                        _fetch(session, source, path, size, cancel, emit)
                        if verified(path, size, digest):
                            break
                    except requests.RequestException:
                        if attempt == 2:
                            raise
                    if cancel.wait(2**attempt):
                        raise CancelledJob()
    if not verified(path, size, digest):
        raise ValueError("Model checksum mismatch")
    return path


def _probe(path):
    import numpy as np
    import onnxruntime as ort

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    session = ort.InferenceSession(str(path), sess_options=opts, providers=["CPUExecutionProvider"])
    inputs = {}
    for tensor in session.get_inputs():
        dims = [n if isinstance(n, int) else d for n, d in zip(tensor.shape, [1, 3, 640, 640], strict=True)]
        inputs[tensor.name] = np.zeros(dims, dtype=np.float32)
    if not all(np.isfinite(x).all() for x in session.run(None, inputs)):
        raise ValueError("Model inference returned invalid values")


def _activate(home, key, cancel, report, offline, check):
    w = WEIGHTS[key]
    root = home / "models" / key
    folder = root / w.sha256
    path = folder / w.name
    if any(p.is_symlink() or p.is_junction() for p in (root.parent, root, folder, path)):
        raise ValueError("Unsafe model path")
    if check or path.exists():
        if not verified(path, w.size, w.sha256):
            raise ValueError("Model not installed or damaged")
        _probe(path)
        if check:
            return
    else:
        root.mkdir(parents=True, exist_ok=True)
        url = f"https://huggingface.co/{w.repo}/resolve/{w.revision}/{w.name}"
        part = transfer(home, url, w.name, w.size, w.sha256, cancel, report, offline)
        if cancel.is_set():
            raise CancelledJob()
        with tempfile.TemporaryDirectory(dir=root) as temp:
            stage = Path(temp) / w.sha256
            stage.mkdir()
            shutil.copyfile(part, stage / w.name)
            if not verified(stage / w.name, w.size, w.sha256):
                raise ValueError("Model changed during installation")
            report({"stage": "verifying", "message": key})
            _probe(stage / w.name)
            if cancel.is_set():
                raise CancelledJob()
            stage.rename(folder)
        if not offline:
            part.unlink(missing_ok=True)
    with tempfile.TemporaryDirectory(dir=root) as temp:
        current = Path(temp) / "active.json"
        current.write_bytes(_receipt(w))
        current.replace(root / "active.json")


def install(home, name, cancel, report, *, offline=None, check=False, source="upstream"):
    from ModuleFolders.Service.Agent.ExternalAgentWriterLease import _interprocess_lock

    token = _SOURCE.set(source)
    try:
        with _interprocess_lock(home / "models"):
            return _install(home, name, cancel, report, offline=offline, check=check)
    finally:
        _SOURCE.reset(token)


def _install(home, name, cancel, report, *, offline=None, check=False):
    if name not in {*BUNDLES, *WEIGHTS, "hayai", "cuda"}:
        raise JobFailure("MANGA_MODEL", "Unknown model")
    if not _LOCK.acquire(blocking=False):
        raise JobFailure("MANGA_BUSY", "A model operation is already running")
    try:
        home.mkdir(parents=True, exist_ok=True)
        keys = BUNDLES.get(name, (name,))
        required = sum(
            m["size"] for m in inventory(home)["models"] if m["name"] in keys and not m["installed"]
        )
        if name in BUNDLES:
            from importlib.util import find_spec

            if any(find_spec(lib) is None for lib in ("numpy", "cv2", "rapidocr_onnxruntime", "onnxruntime")):
                raise JobFailure("OCR_MISSING", "请先修复主程序的 RapidOCR 依赖。")
        if not check and shutil.disk_usage(home).free < 2 * required:
            raise JobFailure("MANGA_DISK", "Not enough space to stage models")
        for key in keys:
            if cancel.is_set():
                raise CancelledJob()
            if key == "cuda":
                from .comic_cuda import prepare

                prepare(home, cancel, report, offline, check)
                continue
            if key == "hayai":
                if check or comic_hayai.present(home):
                    comic_hayai.verify(home)
                else:
                    comic_hayai.install(home, cancel, report, offline=offline, managed=True)
                continue
            _activate(
                home,
                key,
                cancel,
                lambda event: report(
                    {
                        "stage": event.get("stage", "downloading"),
                        "message": key,
                        "completed": event.get("downloaded_bytes", 0),
                        "total": WEIGHTS[key].size,
                    }
                ),
                offline,
                check,
            )
        result = {"models": list(keys)}
        if name == "hayai":
            result["version"] = "2.7-int8"
        return CommittedResult(result)
    except (JobFailure, CancelledJob):
        raise
    except Exception as exc:
        raise JobFailure("MANGA_MODEL_FAILED", f"Model verification failed ({type(exc).__name__})") from None
    finally:
        _LOCK.release()


def manage(args, runtime, cancel):
    if args.command == "doctor":
        from ModuleFolders.Media.compute import detect_adapters
        from importlib.util import find_spec
        import platform
        import psutil

        root = runtime.home if runtime.home.exists() else Path.home()
        adapters = detect_adapters()
        memory = psutil.virtual_memory().available
        free = shutil.disk_usage(root).free
        recommend = "light" if free < 1_500_000_000 or memory < 2_000_000_000 else "recommended"
        data = dict(
            platform=platform.platform(),
            adapters=adapters,
            free=free,
            available_memory=memory,
            recommended=recommend,
            cuda_candidate=any(a.get("vendor") == "nvidia" for a in adapters),
            extension=(runtime._installed() or (None, {}))[1].get("version"),
            dependencies={
                n: find_spec(n) is not None
                for n in ("numpy", "cv2", "rapidocr_onnxruntime", "onnxruntime", "tokenizers")
            },
        )
        print(json.dumps({**data, **inventory(runtime.home)}, ensure_ascii=False, default=str))
    elif args.action == "list":
        print(json.dumps(inventory(runtime.home), ensure_ascii=False))
    else:

        def notify(event):
            print(event.get("message"), event.get("completed"), "/", event.get("total"), file=sys.stderr)

        result = install(
            runtime.home,
            args.name or ("quality" if args.action == "verify" else ""),
            cancel,
            notify,
            offline=args.offline,
            check=args.action == "verify",
            source=args.source,
        )
        print(json.dumps(result.value))
    return 0
