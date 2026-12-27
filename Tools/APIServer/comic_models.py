"""Model inventory and verified, resumable, side-by-side ONNX installations."""

import json
import shutil
import sys
import tempfile
from pathlib import Path
from contextvars import ContextVar
from threading import Lock
from urllib.parse import urljoin, urlsplit

import requests

from ModuleFolders.Infrastructure.DownloadProgress import DownloadProgress
from ModuleFolders.Media.modelscope_download import verified
from ModuleFolders.Service.TaskRuntime.jobs import CancelledJob, CommittedResult, JobFailure
from ModuleFolders.Infrastructure.MangaModelCatalog import (
    BUNDLES, CHARSPOT, CHARSPOT_FILES, CHARSPOT_VERSION, DEFAULT_PRESET, HAYAI_MODELS, WEIGHTS,
    _PYPI, manifest, weight_metadata, weight_url,
)
from . import comic_environment as environment, comic_hayai


_LOCK = Lock()
_SOURCE = ContextVar("manga_source", default="mirror")
_DISPLAY_NAMES = {"koharu_layout_highres": "HighRes", "ppocr-v6-det": "PP-OCRv6 Medium"}


def inventory(home):
    catalog = manifest()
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
        item = dict(name=key, size=w.size, installed=installed, files=[catalog["models"][key]])
        if key in _DISPLAY_NAMES:
            item["display_name"] = _DISPLAY_NAMES[key]
        models.append(item)
    for key, model in HAYAI_MODELS.items():
        files = catalog[key]["files"]
        models.append(
            dict(
                name=key, display_name=f"Hayai {model.precision.upper()}", files=files,
                size=sum(item["size"] for item in files), installed=comic_hayai.present(home, key),
                license=catalog[key]["license"], precision=model.precision, version=model.version,
            )
        )
    models.append(dict(
        name=CHARSPOT, display_name=f"CharSpot {CHARSPOT_VERSION}", files=catalog[CHARSPOT]["files"],
        version=CHARSPOT_VERSION, license=catalog[CHARSPOT]["license"],
        size=sum(w.size for w in CHARSPOT_FILES), installed=charspot_ready(home),
    ))
    from .comic_cuda import compatible, CUDA_WHEELS

    if compatible():
        wheel, size, digest = CUDA_WHEELS[sys.platform]
        models.append(
            dict(
                name="cuda",
                size=size,
                files=[dict(name=Path(wheel).name, size=size, sha256=digest, url=_PYPI + wheel)],
                installed=(home / "runtimes/cuda-1.21.0/onnxruntime").is_dir(),
            )
        )
    for item in models:
        item["present"] = _directory(home, item["name"]).exists()
    return dict(models=models, bundles=BUNDLES, resources=catalog["resources"],
                dependencies=environment.available(home), managed_dependencies=environment.site(home).exists(),
                full_gpu=(home / "runtimes/cuda-1.21.0/nvidia").is_dir(),
                default_preset=DEFAULT_PRESET, offline_dir=str(home / "offline"))


def _receipt(w):
    return json.dumps(weight_metadata(w), sort_keys=True).encode()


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
                in {"huggingface.co", "files.pythonhosted.org", "hf-mirror.com", "mirrors.cloud.tencent.com",
                    "www.modelscope.cn", "cdn-lfs-cn-1.modelscope.cn"}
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
        if offline.is_symlink() or offline.is_junction() or path.is_symlink() or not path.is_file():
            raise ValueError("Missing or invalid offline file")
    else:
        cache = home / "downloads"
        cache.mkdir(parents=True, exist_ok=True)
        path = cache / (digest + ".part")
        if cache.is_symlink() or cache.is_junction() or path.is_symlink():
            raise ValueError("Unsafe cache path")
        if not verified(path, size, digest):
            with requests.Session() as session:
                session.trust_env = False
                if _SOURCE.get() == "upstream":
                    url = url.replace("https://hf-mirror.com/", "https://huggingface.co/", 1)
                else:
                    url = url.replace("https://huggingface.co/", "https://hf-mirror.com/", 1)
                mirror = url.replace(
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


def _directory(home, key):
    if key in WEIGHTS:
        return home / "models" / key / WEIGHTS[key].sha256
    if key in HAYAI_MODELS:
        return comic_hayai.directory(home, key)
    if key == CHARSPOT:
        return home / "models" / CHARSPOT / CHARSPOT_VERSION
    if key in ("cuda", "gpu"):
        return home / "runtimes/cuda-1.21.0"
    if key == "dependencies":
        return environment.site(home)
    raise JobFailure("MANGA_MODEL", "Unknown component")


def _remove(home, key):
    folder = _directory(home, key)
    environment.guard(home, folder)
    if key in WEIGHTS:
        receipt = folder.parent / "active.json"
        environment.guard(home, receipt)
        if receipt.exists() and receipt.read_bytes() == _receipt(WEIGHTS[key]):
            receipt.unlink()
    if folder.exists():
        shutil.rmtree(folder)


def _probe(home, path, cancel, *, side=640):
    code = """
import sys
sys.path.insert(0,sys.argv[1])
def verify(path, side):
    import numpy as np
    import onnxruntime as ort

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    session = ort.InferenceSession(str(path), sess_options=opts, providers=["CPUExecutionProvider"])
    inputs = {}
    for tensor in session.get_inputs():
        dims = [n if isinstance(n, int) else d for n, d in zip(tensor.shape, [1, 3, side, side], strict=True)]
        inputs[tensor.name] = np.zeros(dims, dtype=np.float32)
    if not all(np.isfinite(x).all() for x in session.run(None, inputs)):
        raise ValueError("Model inference returned invalid values")


verify(sys.argv[2], int(sys.argv[3]))
"""
    environment.run([sys.executable,"-I","-B","-c",code,str(environment.site(home)),str(path),str(side)], cancel,
                    "ONNX 模型自检失败，请检查模型及基础依赖。")


def charspot_ready(home, *, folder=None, verify=False, cancel=None):
    """Use metadata for inventory and verify every digest before activation or startup."""
    folder = folder or _directory(home, CHARSPOT)
    try:
        for weight in CHARSPOT_FILES:
            if cancel is not None and cancel.is_set():
                raise CancelledJob()
            path = folder / weight.name
            environment.guard(home, path)
            if not path.is_file() or path.stat().st_size != weight.size:
                return False
            if verify and not verified(path, weight.size, weight.sha256):
                return False
    except (OSError, ValueError):
        return False
    return True


def _charspot(home, cancel, report, offline, check, repair):
    folder = _directory(home, CHARSPOT)

    def probe(root):
        if not charspot_ready(home, folder=root, verify=True, cancel=cancel):
            raise ValueError("Incomplete or damaged CharSpot model")
        _probe(home, root / CHARSPOT_FILES[0].name, cancel, side=256)

    if check or (not repair and folder.exists()):
        probe(folder)
        return
    # HighRes also uses model.onnx. A namespaced offline directory lets both coexist.
    if offline and (offline / CHARSPOT).is_dir():
        if offline.is_symlink() or offline.is_junction():
            raise ValueError("Unsafe offline directory")
        offline = offline / CHARSPOT
    total = sum(w.size for w in CHARSPOT_FILES)
    completed = 0
    with environment.replacement(home, folder, cancel) as stage:
        stage.mkdir()
        for weight in CHARSPOT_FILES:
            def progress(event, offset=completed, name=weight.name):
                report({"stage": "downloading", "message": name, "total": total,
                        "completed": offset + event.get("downloaded_bytes", 0)})

            part = transfer(home, weight_url(weight), weight.name, weight.size, weight.sha256,
                            cancel, progress, offline)
            shutil.copyfile(part, stage / weight.name)
            completed += weight.size
        report({"stage": "verifying", "message": CHARSPOT, "completed": completed, "total": total})
        probe(stage)
    if not offline:
        for weight in CHARSPOT_FILES:
            try:
                (home / "downloads" / (weight.sha256 + ".part")).unlink(missing_ok=True)
            except OSError:
                # A retained download is verified again before it can be reused.
                continue


def _activate(home, key, cancel, report, offline, check, repair):
    w = WEIGHTS[key]
    root = home / "models" / key
    folder = root / w.sha256
    path = folder / w.name
    if any(p.is_symlink() or p.is_junction() for p in (root.parent, root, folder, path)):
        raise ValueError("Unsafe model path")
    if check or (path.exists() and not repair):
        if not verified(path, w.size, w.sha256):
            raise ValueError("Model not installed or damaged")
        _probe(home, path, cancel)
        if check:
            if (root / "active.json").read_bytes() != _receipt(w):
                raise ValueError("Model is not active")
            return
    else:
        root.mkdir(parents=True, exist_ok=True)
        url = weight_url(w)
        part = transfer(home, url, w.name, w.size, w.sha256, cancel, report, offline)
        if cancel.is_set():
            raise CancelledJob()
        with environment.replacement(home, folder, cancel) as stage:
            stage.mkdir()
            shutil.copyfile(part, stage / w.name)
            if not verified(stage / w.name, w.size, w.sha256):
                raise ValueError("Model changed during installation")
            report({"stage": "verifying", "message": key})
            _probe(home, stage / w.name, cancel)
        if not offline:
            part.unlink(missing_ok=True)
    with tempfile.TemporaryDirectory(dir=root) as temp:
        current = Path(temp) / "active.json"
        current.write_bytes(_receipt(w))
        current.replace(root / "active.json")


def install(home, name, cancel, report, *, offline=None, check=False, source="mirror", action="install"):
    from ModuleFolders.Service.Agent.ExternalAgentWriterLease import _interprocess_lock

    if source == "offline":
        offline = home / "offline"
    token = _SOURCE.set(source)
    try:
        with _interprocess_lock(home / "models"):
            return _install(home, name, cancel, report, offline=offline, action="verify" if check else action)
    finally:
        _SOURCE.reset(token)


def _install(home, name, cancel, report, *, offline=None, action="install"):
    if action not in ("install", "verify", "repair", "remove") or (action == "remove" and name in BUNDLES):
        raise JobFailure("MANGA_MODEL", "Choose one managed component")
    check, repair = action == "verify", action == "repair"
    if name not in {*BUNDLES, *WEIGHTS, *HAYAI_MODELS, CHARSPOT, "cuda", "dependencies", "gpu"}:
        raise JobFailure("MANGA_MODEL", "Unknown model")
    if not _LOCK.acquire(blocking=False):
        raise JobFailure("MANGA_BUSY", "A model operation is already running")
    try:
        home.mkdir(parents=True, exist_ok=True)
        keys = BUNDLES.get(name, (name,))
        for key in (*keys, "dependencies"):
            environment.guard(home, _directory(home, key))
        if cancel.is_set():
            raise CancelledJob()
        if action == "remove":
            _remove(home, name)
            return CommittedResult({"models": [name], "action": action})
        if name == "dependencies":
            if check:
                environment.verify(home, cancel)
            else:
                environment.prepare(home, cancel, report, _SOURCE.get(), offline)
            return CommittedResult({"models": [name], "action": action})
        required = sum(
            m["size"] for m in inventory(home)["models"] if m["name"] in keys and (repair or not m["installed"])
        )
        if name in BUNDLES:
            try:
                environment.verify(home, cancel)
            except JobFailure:
                if check:
                    raise
                environment.prepare(home, cancel, report, _SOURCE.get(), offline)
        if not check and shutil.disk_usage(home).free < 2 * required:
            raise JobFailure("MANGA_DISK", "Not enough space to stage models")
        for key in keys:
            if cancel.is_set():
                raise CancelledJob()
            report({"stage": action, "message": key, "completed": 0, "total": None})
            if key in ("cuda", "gpu"):
                from .comic_cuda import prepare

                prepare(home, cancel, report, offline, check, repair=repair, full=key == "gpu", source=_SOURCE.get())
                continue
            if key == CHARSPOT:
                _charspot(home, cancel, report, offline, check, repair)
                continue
            if key in HAYAI_MODELS:
                if check or (not repair and comic_hayai.present(home, key)):
                    comic_hayai.verify(home, key, cancel)
                else:
                    comic_hayai.install(home, cancel, report, key=key, offline=offline, managed=True, repair=repair)
                continue
            _activate(
                home,
                key,
                cancel,
                lambda event: report(
                    {
                        "stage": event.get("stage", "downloading"),
                        "message": _DISPLAY_NAMES.get(key, key),
                        "completed": event.get("downloaded_bytes", 0),
                        "total": WEIGHTS[key].size,
                    }
                ),
                offline,
                check,
                repair,
            )
        result = {"models": list(keys), "action": action}
        if name in HAYAI_MODELS:
            result["version"] = HAYAI_MODELS[name].version
        elif name == CHARSPOT:
            result["version"] = CHARSPOT_VERSION
        return CommittedResult(result)
    except (JobFailure, CancelledJob):
        raise
    except Exception as exc:
        raise JobFailure("MANGA_MODEL_FAILED", f"Model verification failed ({type(exc).__name__})") from None
    finally:
        _LOCK.release()


def hardware(home):
    from ModuleFolders.Media.compute import detect_adapters
    import platform
    import psutil

    adapters = detect_adapters()
    memory = psutil.virtual_memory()
    free = shutil.disk_usage(home if home.exists() else Path.home()).free
    recommend = "light" if free < 1_500_000_000 or memory.available < 3 * 1024**3 else DEFAULT_PRESET
    return dict(
        platform=platform.platform(),
        adapters=adapters,
        free=free,
        available_memory=memory.available,
        total_memory=memory.total,
        recommended=recommend,
        cuda_candidate=any(a.get("vendor") == "nvidia" for a in adapters),
        dependencies=environment.available(home),
    )


def manage(args, runtime, cancel):
    if args.command == "doctor":
        data = hardware(runtime.home)
        data["extension"] = (runtime._installed() or (None, {}))[1].get("version")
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
            action=args.action,
        )
        print(json.dumps(result.value))
    return 0
