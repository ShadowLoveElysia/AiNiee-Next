"""Prepare once, then run the same non-interactive command as a scheduled task."""

import subprocess
import sys
from pathlib import Path

from rich.prompt import Confirm, IntPrompt, Prompt


def interactive():
    from ModuleFolders.Infrastructure.MangaModelCatalog import BUNDLES, DEFAULT_PRESET, RESOURCES
    from .comic_cli import ROOT

    def start(*args):
        return subprocess.run([sys.executable, str(ROOT / "ainiee_cli.py"), "manga", *args]).returncode

    while True:
        print("\n漫画翻译  ·  Manga\n1  整卷翻译    2  多卷队列    3  任务列表    4  恢复任务")
        print("5  暂停任务    6  质量报告    7  运行诊断    8  安装模型    9  终止任务    0  返回")
        action = Prompt.ask("选择操作", choices=list("0123456789"), default="1")
        if action == "0":
            return 0
        if action == "7":
            start("doctor")
            continue
        if action == "8":
            for preset, keys in BUNDLES.items():
                ram, gpu = RESOURCES[preset]
                print(f"{preset} · RapidOCR {' '.join(keys)} · 建议内存 {ram} GiB · 可选显存 {gpu} GiB")
            name = Prompt.ask(
                "模型组合", choices=[*BUNDLES, "cuda"], default=DEFAULT_PRESET
            )
            if Confirm.ask("下载并校验缺少的模型？", default=False):
                start("models", "install", name)
            continue
        if action == "3":
            start("status")
            continue
        if action in {"5", "6", "9"}:
            job = Prompt.ask("任务 ID").strip()
            if action != "9" or Confirm.ask(
                "终止后不能继续此任务。保留已完成结果和回执，已发出的请求可能计费。确定终止？", default=False
            ):
                start({"5": "pause", "6": "report", "9": "terminate"}[action], job)
            continue
        if action == "4":
            args = ["resume", Prompt.ask("任务 ID").strip()]
        else:
            path = Path(Prompt.ask("输入目录、漫画压缩包或工程路径").strip().strip('"')).expanduser()
            args = [
                "batch" if action == "2" else "run",
                str(path),
                "-s",
                Prompt.ask("原文语言", default="Japanese"),
                "-t",
                Prompt.ask("目标语言", default="Chinese"),
            ]
            ocr = Prompt.ask(
                "识别方式", choices=["auto", "rapidocr", "hayai", "cloud_ocr", "vision"], default="auto"
            )
            if ocr != "auto":
                args += ["--ocr", ocr]
            if ocr in {"vision", "cloud_ocr"}:
                scope = "整页工作图" if ocr == "vision" else "文字裁图"
                if not Confirm.ask(f"允许向识别服务发送{scope}并产生费用？", default=False):
                    continue
                args += ["--allow-images", "--vision-model", Prompt.ask("视觉模型")]
        args += ["--preset", Prompt.ask("模型预设", choices=list(BUNDLES), default=DEFAULT_PRESET)]
        args += ["--device", Prompt.ask("设备", choices=["auto", "cpu", "cuda"], default="auto")]
        if "--allow-images" in args or Confirm.ask(
            "使用当前 API 翻译文本和上下文，可能产生费用？", default=False
        ):
            if "--allow-images" in args and not Confirm.ask(
                "允许向当前翻译 API 发送文本及上下文并计费？", default=False
            ):
                continue
            args += ["--allow-cloud"]
            if action == "4":
                if Confirm.ask("恢复时仍允许发送原任务范围内的图片？", default=False):
                    args += ["--allow-images"]
            else:
                args += ["--max-calls", str(IntPrompt.ask("每卷调用阶段上限", default=500))]
        elif action != "4":
            model = Prompt.ask(
                "本地翻译，saved 表示仅使用已有译稿",
                choices=["hymt-q4", "index-q4", "saved"],
                default="saved",
            )
            if model != "saved":
                args += ["--local-model", model]
        start(*args)
