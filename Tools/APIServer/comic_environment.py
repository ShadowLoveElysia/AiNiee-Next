"""Isolated, replaceable OCR and GPU dependencies for the managed manga worker."""

import os
import shutil
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from importlib.util import find_spec
from pathlib import Path

from ModuleFolders.Media.package_sources import SOURCES
from ModuleFolders.Service.TaskRuntime.jobs import CancelledJob, JobFailure
from ModuleFolders.Service.TaskRuntime.processes import OwnedProcessTree, launch_options

MODULES = (
    "numpy",
    "cv2",
    "rapidocr_onnxruntime",
    "onnxruntime",
    "tokenizers",
    "onnx",
    "PIL",
)
BASE = (
    "numpy>=2.0.2,<3",
    "opencv-python>=4.10,<5",
    "rapidocr-onnxruntime==1.4.4",
    "onnxruntime==1.21.0",
    "tokenizers>=0.21,<0.23",
    "onnx>=1.18,<2",
    "Pillow>=12,<13",
)
GPU = (
    "nvidia-cuda-runtime-cu12>=12,<13",
    "nvidia-cublas-cu12>=12,<13",
    "nvidia-cudnn-cu12>=9,<10",
    "nvidia-cufft-cu12>=11,<12",
    "nvidia-cuda-nvrtc-cu12>=12,<13",
    "nvidia-nvjitlink-cu12>=12,<13",
)
_CHECK = """
import sys
sys.path.insert(0, sys.argv[1])
import cv2, numpy, onnxruntime as ort, onnx, tokenizers
from PIL import Image
from rapidocr_onnxruntime import RapidOCR
if 'CPUExecutionProvider' not in ort.get_available_providers():
    raise RuntimeError('CPU provider')
cv2.countNonZero(numpy.zeros((2,2), dtype=numpy.uint8))
RapidOCR(intra_op_num_threads=1, inter_op_num_threads=1)
"""


def site(home):
    return home / "runtimes" / "python"


def available(home):
    folder = site(home)
    return {
        name: (folder / name / "__init__.py").is_file() or find_spec(name) is not None
        for name in MODULES
    }


def run(args, cancel, message, timeout=180):
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.upper().startswith(("PIP_", "UV_", "PYTHON", "AINIEE_"))
    }
    with subprocess.Popen(
        args,
        **launch_options(),
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    ) as process:
        tree = OwnedProcessTree(process)
        deadline = time.monotonic() + timeout
        while process.poll() is None:
            if cancel.wait(0.25):
                tree.terminate()
                raise CancelledJob()
            if time.monotonic() >= deadline:
                tree.terminate()
                raise JobFailure("MANGA_TIMEOUT", message)
        if process.returncode:
            raise JobFailure("MANGA_DEPENDENCIES", message)


def verify(home, cancel):
    folder = site(home)
    guard(home, folder)
    run(
        [sys.executable, "-I", "-B", "-c", _CHECK, str(folder)],
        cancel,
        "漫画基础依赖自检失败，请选择基础依赖并修复。",
    )


def guard(home, target):
    if not target.is_relative_to(home) or target == home:
        raise ValueError("Invalid managed directory")
    path = home
    for part in (".", *target.relative_to(home).parts):
        path /= part
        if part == ".." or path.is_symlink() or path.is_junction():
            raise ValueError("Unsafe managed directory")


@contextmanager
def replacement(home, target, cancel):
    """Only displace the installed copy after the staged copy passed its probes."""
    guard(home, target)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(
        dir=target.parent, prefix=".install-", ignore_cleanup_errors=True
    ) as tmp:
        staged = Path(tmp) / "ready"
        yield staged
        if cancel.is_set():
            raise CancelledJob()
        guard(home, target)
        old = Path(tmp) / "previous"
        if target.exists():
            target.rename(old)
        try:
            staged.rename(target)
        except OSError:
            if old.exists():
                old.rename(target)
            raise


def packages(folder, requirements, cancel, source, offline):
    uv = shutil.which("uv")
    if uv:
        command = [
            uv,
            "--no-config",
            "pip",
            "install",
            "--python",
            sys.executable,
            "--only-binary",
            ":all:",
        ]
    elif find_spec("pip"):
        command = [
            sys.executable,
            "-I",
            "-m",
            "pip",
            "--isolated",
            "install",
            "--only-binary=:all:",
        ]
    else:
        # A portable CPython can ship ensurepip without installing pip into the host.
        import sysconfig

        bundled = Path(sysconfig.get_path("stdlib")) / "ensurepip" / "_bundled"
        wheel = next(bundled.glob("pip-*.whl"), None)
        if not wheel:
            raise JobFailure(
                "MANGA_INSTALLER", "未找到 uv、pip 或内置安装包，请先修复主程序。"
            )
        command = [
            sys.executable,
            "-I",
            "-B",
            "-c",
            "import sys,runpy;sys.path.insert(0,sys.argv.pop(1));runpy.run_module('pip',run_name='__main__')",
            str(wheel),
            "--isolated",
            "install",
            "--only-binary=:all:",
        ]
    if offline:
        if not offline.is_dir() or offline.is_symlink() or offline.is_junction():
            raise JobFailure("MANGA_OFFLINE", "请先把所需 wheel 文件放入离线目录。")
        command.extend(["--no-index", "--find-links", str(offline)])
    else:
        command.extend(
            ["--index-url", SOURCES["nju" if source == "mirror" else "official"][0]]
        )
    run(
        [*command, "--target", str(folder), *requirements],
        cancel,
        "漫画依赖安装失败，请检查磁盘空间和下载源，或使用离线安装。",
        timeout=1500,
    )


def prepare(home, cancel, report, source, offline):
    report(
        dict(
            stage="installing", message="RapidOCR · OpenCV · ONNX", completed=0, total=2
        )
    )
    with replacement(home, site(home), cancel) as staged:
        packages(staged, BASE, cancel, source, offline)
        report(dict(stage="verifying", message="RapidOCR · ONNX", completed=1, total=2))
        run(
            [sys.executable, "-I", "-B", "-c", _CHECK, str(staged)],
            cancel,
            "新环境自检失败，已保留原环境。",
        )
