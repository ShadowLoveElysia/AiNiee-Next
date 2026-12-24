"""Optional Python 3.12 CUDA execution provider. Never modify host site-packages."""

import platform
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile

from ModuleFolders.Infrastructure.MangaModelCatalog import CUDA_WHEELS, _PYPI
from ModuleFolders.Service.TaskRuntime.jobs import CancelledJob, JobFailure

_TEST = """
import sys
sys.path.insert(0, sys.argv[3])
import numpy as np
sys.path.insert(0, sys.argv[1])
import onnxruntime as ort
if sys.argv[4] == "managed":
    ort.preload_dlls(directory="")
elif sys.platform == "win32" and sys.argv[2]:
    ort.preload_dlls(directory=sys.argv[2])
from onnx import helper, TensorProto
x = helper.make_tensor_value_info('x',TensorProto.FLOAT,[2,2])
y = helper.make_tensor_value_info('y',TensorProto.FLOAT,[2,2])
graph = helper.make_graph([helper.make_node('MatMul',['x','x'],['y'])],'probe',[x],[y])
data = helper.make_model(graph,opset_imports=[helper.make_opsetid('',17)],ir_version=9)
opts=ort.SessionOptions()
opts.add_session_config_entry('session.disable_cpu_ep_fallback','1')
runner=ort.InferenceSession(data.SerializeToString(),sess_options=opts,providers=['CUDAExecutionProvider'])
if 'CUDAExecutionProvider' not in runner.get_providers():raise RuntimeError('CUDA not active')
if not np.allclose(runner.run(None,{'x':np.ones((2,2),np.float32)})[0],2):raise ValueError('GPU result invalid')
"""


def compatible():
    return (
        sys.version_info[:2] == (3, 12)
        and platform.machine().lower() in {"amd64", "x86_64"}
        and sys.platform in CUDA_WHEELS
    )


def _check(folder, home):
    if not (folder / "onnxruntime/__init__.py").is_file():
        raise JobFailure("MANGA_CUDA", "请先安装漫画 GPU 组件。")
    lib = Path(__file__).resolve().parents[2] / "Resource/MediaRuntime/Lib/site-packages/torch/lib"
    try:
        subprocess.run(
            [
                sys.executable,
                "-I",
                "-B",
                "-c",
                _TEST,
                str(folder.resolve()),
                str(lib) if lib.is_dir() else "",
                str(home / "runtimes/python"),
                "managed" if (folder / "nvidia").is_dir() else "",
            ],
            check=True,
            capture_output=True,
            timeout=75,
        )
    except (OSError, subprocess.SubprocessError):
        raise JobFailure(
            "MANGA_CUDA", "CUDA 自检失败，请检查 NVIDIA 驱动、CUDA 12 和 cuDNN 9。仍可使用 CPU。"
        ) from None


def prepare(home, cancel, report, offline, check, *, repair=False, full=False, source="mirror"):
    from .comic_environment import replacement, packages, GPU
    from .comic_models import transfer

    if not compatible():
        raise JobFailure("MANGA_CUDA", "需要 Windows 或 Linux x64 与 Python 3.12。")
    filename, size, sha = CUDA_WHEELS[sys.platform]
    parent = home / "runtimes"
    target = parent / "cuda-1.21.0"
    if target.is_symlink() or parent.is_symlink() or target.is_junction() or parent.is_junction():
        raise ValueError("Unsafe CUDA path")
    if check or (target.exists() and not repair and not full):
        _check(target, home)
        return
    parent.mkdir(parents=True, exist_ok=True)

    def progress(event):
        report(
            dict(message="CUDA", stage="downloading", completed=event.get("downloaded_bytes", 0), total=size)
        )

    archive = transfer(home, _PYPI + filename, Path(filename).name, size, sha, cancel, progress, offline)
    with replacement(home, target, cancel) as stage, ZipFile(archive) as wheel:
        if full or (target / "nvidia").is_dir():
            report(dict(message="CUDA 12 · cuDNN 9", stage="installing", completed=0, total=None))
            packages(stage, GPU, cancel, source, offline)
        for entry in wheel.infolist():
            if cancel.is_set():
                raise CancelledJob()
            if (
                entry.filename.startswith("onnxruntime/")
                and ".." not in entry.filename
                and "\\" not in entry.filename
            ):
                wheel.extract(entry, stage)
        _check(stage, home)
        if cancel.is_set():
            raise CancelledJob()
    if not offline:
        archive.unlink(missing_ok=True)
