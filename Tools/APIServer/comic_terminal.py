"""Prepare once, then run the same non-interactive command as a scheduled task."""

import subprocess
import sys
from pathlib import Path

from rich.prompt import Confirm, IntPrompt, Prompt

from ModuleFolders.Infrastructure.MangaModelCatalog import (
    BUNDLES, CHARSPOT, CHARSPOT_MODES, CHARSPOT_PRESETS, DEFAULT_PRESET, HAYAI_MODELS,
)


def _local_options(args, *, hayai=False):
    preset = Prompt.ask("模型预设", choices=list(BUNDLES), default=DEFAULT_PRESET)
    args.extend(["--preset", preset])
    if preset != "light":
        args.extend(["--device", Prompt.ask("设备", choices=["auto", "cpu", "cuda"], default="auto")])
    if hayai and "hayai" in BUNDLES[preset]:
        precision = Prompt.ask(
            "Hayai 精度（FP32 需单独安装 hayai-fp32）",
            choices=[model.precision for model in HAYAI_MODELS.values()], default="int8",
        )
        args.extend(["--hayai-precision", precision])
        if preset in CHARSPOT_PRESETS:
            mode = Prompt.ask(
                "日文 CharSpot 交叉识别（需单独安装 charspot，off 关闭、auto 按需、all 全量）",
                choices=list(CHARSPOT_MODES), default="off",
            )
            args.extend(["--charspot-mode", mode])
            return mode
    return "off"


def _language_form():
    from .comic_settings import ImageSettings
    from .comic_language_cli import STAGES
    from rich import print as render
    from rich.text import Text

    options = ImageSettings().options
    presets = [p["id"] for p in options["presets"]]
    for p in options["presets"]:
        render(Text(f"{p['id']} · {p['name']} · {p['model']}"))
    print("run 整卷处理 / ocr 仅识别 / translate 复用原文重译 / bilingual 视觉双语")
    print(
        "review 生成审校候选 / compare 生成另一译稿 / audit 检查术语 / fix 修复术语 / extract 抽取术语 / render 仅排版"
    )
    stage = Prompt.ask("阶段", choices=list(STAGES), default="translate")
    command = "batch" if Confirm.ask("按目录批量处理多卷？", default=False) else "run"
    args = [
        command,
        Prompt.ask("输入或已有 .amproj 路径").strip().strip('"'),
        "--stage",
        stage,
    ]
    if command == "run":
        page = Prompt.ask("单页 ID，回车处理全部", default="")
        if page:
            args += ["--page-id", page]
            if stage in {"translate", "compare", "review", "fix"}:
                for item in Prompt.ask("指定文字框 ID，以空格分隔", default="").split():
                    args += ["--item", item]
    args += ["--volume-index", str(IntPrompt.ask("起始卷号", default=1))]
    choices = options["rules_profiles"]
    rules = Prompt.ask("规则档案", choices=["inherit", *choices], default="inherit")
    if rules != "inherit":
        args += ["--rules-profile", rules]
    args += [
        "--glossary"
        if Confirm.ask("启用术语与角色规则？", default=options["glossary"])
        else "--no-glossary"
    ]
    if Confirm.ask("使用剧情与称呼记忆？", default=True):
        if Confirm.ask("使用主程序 RAG 检索历史对白？", default=False):
            args += ["--rag"]
        if Confirm.ask("启用 OpenAI 工具调用的累计剧情记忆？", default=False):
            args += ["--tools"]
        series = Prompt.ask("共享已定稿的前卷参考，留空只使用本卷", default="")
        if series:
            args += ["--series", series]
    else:
        args += ["--no-consistency"]

    def choose(title, flag):
        if not presets:
            raise ValueError("请先创建 API 预设")
        args.extend([flag, Prompt.ask(title, choices=presets)])

    direct = stage == "run" and Confirm.ask(
        "使用已配置的云端图像编辑接口一键直出？", default=False
    )
    if direct:
        args += ["--engine", "direct", "--use-profile-images"]
    images = False
    ocr = None
    remote = stage not in {"ocr", "render", "audit"}
    if stage in {"ocr", "bilingual", "run"}:
        ocr = (
            "vision"
            if stage == "bilingual" or direct
            else Prompt.ask(
                "识别",
                choices=["rapidocr", "hayai", "cloud_ocr", "vision"],
                default="rapidocr",
            )
        )
        if not direct:
            args += ["--ocr", ocr]
        if ocr in {"vision", "cloud_ocr"}:
            choose("识别 API", "--ocr-api")
            images = remote = True
        if stage == "ocr" and Confirm.ask("重新识别已有原文的页面？", default=False):
            args += ["--refresh-ocr"]
    if stage in {"run", "translate", "compare", "extract", "fix"}:
        choose("文本 API", "--text-api")
    if stage == "review" or (
        stage in {"run", "translate", "bilingual"}
        and Confirm.ask("追加独立文本审校？", default=False)
    ):
        choose("审校 API", "--review-api")
        if stage != "review":
            args += ["--auto-review"]
    if stage in {"render", "run", "bilingual"} and Confirm.ask(
        "用独立视觉预设复核异常译图？", default=False
    ):
        choose("视觉复核 API", "--visual-api")
        remote = images = True
    if images:
        if not Confirm.ask(
            "允许向所选图像服务发送对应裁图或整页及必要参考？", default=False
        ):
            return
        args += ["--allow-images"]
    if remote:
        if not Confirm.ask(
            "允许所选 API 处理台词、上下文和规则并计费？", default=False
        ):
            return
        args += [
            "--allow-cloud",
            "--max-calls",
            str(IntPrompt.ask("每卷调用上限", default=500)),
        ]
    if _local_options(args, hayai=ocr == "hayai") != "off":
        args += ["--source", Prompt.ask("新工程原文语言（交叉识别须明确为日文）", default="auto")]
    return args


def interactive():
    from ModuleFolders.Infrastructure.MangaModelCatalog import (
        RESOURCES,
        WEIGHTS,
    )
    from .comic_cli import ROOT

    def start(*args):
        return subprocess.run(
            [sys.executable, str(ROOT / "ainiee_cli.py"), "manga", *args]
        ).returncode

    while True:
        print(
            "\n漫画翻译  ·  Manga\n1  整卷翻译    2  多卷队列    3  任务列表    4  恢复任务"
        )
        print("5  暂停任务    6  质量报告    7  运行诊断    8  组件管理    9  终止任务")
        print("10  导入工程到工作台    11  一键准备环境    0  返回")
        print(
            "12  漫画语言工作台    13  查看预设及规则档案    14  导出语言报告或采纳候选"
        )
        action = Prompt.ask(
            "选择操作", choices=[str(n) for n in range(15)], default="1"
        )
        if action == "13":
            start("presets")
            continue
        if action == "12":
            try:
                args = _language_form()
            except (ValueError, OSError):
                print("读取预设失败，请检查 API 设置。")
                continue
            if args:
                start(*args)
            continue
        if action == "14":
            op = Prompt.ask(
                "结果",
                choices=["results", "original", "apply", "merge"],
                default="results",
            )
            cmd = [op, Prompt.ask("工程 .amproj 路径").strip().strip('"')]
            if op != "original":
                cmd.append(Prompt.ask("任务 ID"))
            if op == "merge":
                cmd += ["--rules-profile", Prompt.ask("目标规则档案")]
                if start(*cmd) == 0 and Confirm.ask(
                    "已审阅导出的候选，同意合并新增项？", default=False
                ):
                    start(
                        *cmd,
                        "--confirm",
                        Prompt.ask("输入上面的 confirm 校验值").strip(),
                    )
                continue
            if op != "results":
                cmd.append(Prompt.ask("页面 ID"))
            if op == "apply":
                if not Confirm.ask("使用候选译文更新此页未锁定的台词？", default=False):
                    continue
                cmd += ["--yes"]
            else:
                cmd += ["-o", Prompt.ask("新 JSON 文件路径").strip().strip('"')]
                if op == "results" and Confirm.ask(
                    "仅导出可供规则管理页导入的术语和角色？", default=False
                ):
                    cmd += ["--rules"]
            start(*cmd)
            continue
        if action == "0":
            return 0
        if action == "10":
            start(
                "import-project", Prompt.ask("可信 .amproj 工程目录").strip().strip('"')
            )
            continue
        if action == "11":
            if Confirm.ask("下载安装漫画扩展、依赖并校验模型？", default=False):
                start(
                    "prepare",
                    Prompt.ask(
                        "模型预设", choices=list(BUNDLES), default=DEFAULT_PRESET
                    ),
                )
            continue
        if action == "7":
            start("doctor")
            continue
        if action == "8":
            for preset, keys in BUNDLES.items():
                ram, gpu = RESOURCES[preset]
                print(
                    f"{preset} · RapidOCR {' '.join(keys)} · 建议内存 {ram} GiB · 可选显存 {gpu} GiB"
                )
            name = Prompt.ask(
                "组件或模型组合",
                choices=[*BUNDLES, "cuda", "gpu", "dependencies", *HAYAI_MODELS, CHARSPOT, *WEIGHTS],
                default=DEFAULT_PRESET,
            )
            operation = Prompt.ask(
                "安装 / 校验 / 修复",
                choices=["install", "verify", "repair"],
                default="verify",
            )
            if operation == "verify" or Confirm.ask(
                "将下载并校验所选组件，继续？", default=False
            ):
                start("models", operation, name)
            continue
        if action == "3":
            start("status")
            continue
        if action in {"5", "6", "9"}:
            job = Prompt.ask("任务 ID").strip()
            if action != "9" or Confirm.ask(
                "终止后不能继续此任务。保留已完成结果和回执，已发出的请求可能计费。确定终止？",
                default=False,
            ):
                start({"5": "pause", "6": "report", "9": "terminate"}[action], job)
            continue
        if action == "4":
            args = ["resume", Prompt.ask("任务 ID").strip()]
        else:
            path = Path(
                Prompt.ask("输入目录、漫画压缩包或工程路径").strip().strip('"')
            ).expanduser()
            args = [
                "batch" if action == "2" else "run",
                str(path),
                "-s",
                Prompt.ask("原文语言", default="Japanese"),
                "-t",
                Prompt.ask("目标语言", default="Chinese"),
            ]
            engine = Prompt.ask(
                "一键直出 direct / 传统翻译 traditional",
                choices=["direct", "traditional"],
                default="direct",
            )
            args += ["--engine", engine]
            ocr = "auto"
            if engine == "traditional":
                ocr = Prompt.ask(
                    "识别方式",
                    choices=["auto", "rapidocr", "hayai", "cloud_ocr", "vision"],
                    default="auto",
                )
                if ocr != "auto":
                    args += ["--ocr", ocr]
            if engine == "direct" or ocr in {"vision", "cloud_ocr"}:
                scope = (
                    "整页图片（识别与图像编辑）"
                    if engine == "direct"
                    else "整页工作图"
                    if ocr == "vision"
                    else "文字裁图"
                )
                if not Confirm.ask(
                    f"允许向识别服务发送{scope}并产生费用？", default=False
                ):
                    continue
                args += ["--allow-images"]
                if Confirm.ask("使用工作台已保存的漫画图像接口？", default=True):
                    args += ["--use-profile-images"]
                else:
                    args += ["--vision-model", Prompt.ask("环境变量接口的视觉模型")]
        if action == "4" or engine == "traditional":
            _local_options(args, hayai=action == "4" or ocr in {"auto", "hayai"})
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
                    if Confirm.ask("使用工作台已保存的漫画图像接口？", default=True):
                        args += ["--use-profile-images"]
            else:
                args += [
                    "--max-calls",
                    str(IntPrompt.ask("每卷调用阶段上限", default=500)),
                ]
        elif action != "4":
            model = Prompt.ask(
                "本地翻译，saved 表示仅使用已有译稿",
                choices=["hymt-q4", "index-q4", "saved"],
                default="saved",
            )
            if model != "saved":
                args += ["--local-model", model]
        start(*args)
