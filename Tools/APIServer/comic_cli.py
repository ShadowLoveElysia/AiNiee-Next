"""Terminal entry point for the managed extension. No Web server or legacy task is involved."""

import argparse
import hashlib
import json
import os
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path
from threading import Event
from ModuleFolders.Infrastructure.MangaModelCatalog import (
    BUNDLES,
    CHARSPOT_MODES,
    DEFAULT_PRESET,
    HAYAI_MODELS,
)

from .comic_runtime import runtime, worker_package
from . import comic_language_cli as language_cli
from ModuleFolders.Infrastructure.TaskConfig.ConfigProfileService import (
    ConfigConflictError,
)
from .comic_worker import active_charspot, active_hayai, configure_quotes, configure_recheck, unpack_worker

ROOT = Path(__file__).resolve().parents[2]
_OCR_REVIEW_COMMANDS = ("ocr-review", "ocr-resolve")
_EXTENSION_COMMANDS = ("layout", "blend", *_OCR_REVIEW_COMMANDS)


def parser():
    cli = argparse.ArgumentParser(prog="ainiee manga")
    commands = cli.add_subparsers(dest="command", required=True)
    commands.add_parser("doctor")
    language_cli.add_commands(commands)
    prepare = commands.add_parser("prepare", help="安装并验证扩展、基础环境和模型组合")
    prepare.add_argument(
        "preset", choices=tuple(BUNDLES), default=DEFAULT_PRESET, nargs="?"
    )
    prepare.add_argument("--gpu", action="store_true")
    prepare.add_argument("--repair", action="store_true")
    register = commands.add_parser(
        "import-project", help="将外部 .amproj 安全复制到工作台"
    )
    register.add_argument("project", type=Path)
    for command in _EXTENSION_COMMANDS:
        commands.add_parser(command, add_help=False).add_argument(
            "arguments", nargs=argparse.REMAINDER
        )
    installation = commands.add_parser(
        "install",
        help="install a verified extension from the release channel or a trusted local build",
    )
    installation.add_argument("--wheel", type=Path)
    installation.add_argument("--sha256")
    models = commands.add_parser("models")
    models.add_argument(
        "action", choices=["list", "install", "verify", "repair", "remove"]
    )
    models.add_argument("name", nargs="?")
    models.add_argument(
        "--yes", action="store_true", help="confirm removing a managed component"
    )
    models.add_argument("--offline", type=Path)
    models.add_argument("--source", choices=["upstream", "mirror"], default="mirror")
    for name in (
        "run",
        "batch",
        "resume",
        "report",
        "status",
        "cancel",
        "pause",
        "terminate",
    ):
        p = commands.add_parser(name)
        p.add_argument("--json", action="store_true")
        if name in {"run", "batch"}:
            language_cli.add_flags(p)
            p.add_argument("input", type=Path)
            p.add_argument("-s", "--source", default="auto")
            p.add_argument("-t", "--target", default="Chinese")
            p.add_argument("--resume", action="store_true")
            p.add_argument(
                "--ocr", choices=["rapidocr", "hayai", "cloud_ocr", "vision"]
            )
            p.add_argument(
                "--engine", choices=["traditional", "direct"], default="traditional"
            )
            p.add_argument("--vision-model")
            p.add_argument(
                "--direction",
                choices=["auto", "vertical", "horizontal"],
                default="auto",
            )
            p.add_argument(
                "--no-auto-repair",
                action="store_true",
                help="关闭传统漫画的本地自动修复",
            )
            p.add_argument("--dry-run", action="store_true")
            p.add_argument(
                "--local-model", choices=["index-q4", "hymt-q4", "index-q6", "hymt-q6"]
            )
            p.add_argument("--model-root", type=Path)
        else:
            p.add_argument("--project", type=Path)
            p.add_argument("job_id", nargs="?" if name == "status" else None)
        if name in {"run", "batch", "resume"}:
            if name != "batch":
                language_cli.add_recheck_flags(p)
            p.add_argument(
                "-o",
                "--output",
                type=Path,
                help="parent directory for new delivery folders",
            )
            p.add_argument("--device", choices=["auto", "cpu", "cuda"], default="auto")
            p.add_argument(
                "--hayai-precision", choices=[m.precision for m in HAYAI_MODELS.values()],
                default="int8", help="本地 Hayai 精度。FP32 需单独安装 hayai-fp32，默认 INT8。",
            )
            p.add_argument("--preset", choices=tuple(BUNDLES), default=DEFAULT_PRESET)
            p.add_argument(
                "--charspot-mode", choices=CHARSPOT_MODES, default="off",
                help="在 quality 或 highres 预设下用 CharSpot CPU 交叉识别日文 Hayai 裁片，off 关闭、auto 按需、all 全量。",
            )
            p.add_argument(
                "--allow-cloud",
                action="store_true",
                help="authorize sending text to the active API",
            )
            p.add_argument(
                "--allow-images",
                action="store_true",
                help="also authorize the selected image services",
            )
            p.add_argument(
                "--use-profile-images",
                action="store_true",
                help="使用当前漫画设置中已保存的视觉和图像编辑接口",
            )
            p.add_argument(
                "--max-calls",
                type=int,
                help="stage budget per volume, including retries",
            )
            if name == "resume":
                p.add_argument("--retry-unknown", action="store_true")
                p.add_argument("--model-root", type=Path)
    return cli


@contextmanager
def _extension(device, preset=DEFAULT_PRESET, hayai_precision="int8", charspot_mode="off"):
    path, env, reason = worker_package(runtime, preset, device, hayai_precision, charspot_mode)
    if reason:
        notice = {
            "light": "轻量预设不启用 Hayai。",
            "extension": "当前扩展不支持 FP32，沿用 INT8 配置。",
            "missing": "未找到完整的 hayai-fp32 组件，沿用 INT8 配置。",
            "invalid": "Hayai 文件校验失败，已禁用，请修复所选组件。",
        }
        print(notice[reason], file=sys.stderr)
    env["AINIEE_MANGA_MANAGED_ROOT"] = str(ROOT)
    keys = {*env, "AINIEE_MANGA_HOME", "AINIEE_MANGA_HAYAI_MODEL", "AINIEE_MANGA_REQUESTED_DEVICE"}
    before = {key: os.environ.get(key) for key in keys}
    os.environ.update(env)
    try:
        with unpack_worker(path, runtime.data, env["AINIEE_MANGA_DEVICE"],
                           hayai_home=env["AINIEE_MANGA_HAYAI_HOME"]) as directory:
            sys.path.insert(0, directory)
            try:
                if not configure_quotes():
                    os.environ["AINIEE_MANGA_SUPPORTS_QUOTES"] = "0"
                configure_recheck()
                precision = active_hayai() if hayai_precision == "fp32" or charspot_mode != "off" else None
                if hayai_precision == "fp32":
                    print(f"Hayai · {precision.upper() if precision else '不可用，请检查模型和基础依赖'}", file=sys.stderr)
                if charspot_mode != "off":
                    mode = active_charspot(precision)
                    if mode == "off":
                        fallback = env["AINIEE_MANGA_CHARSPOT_FALLBACK"] or ("invalid" if precision else "hayai")
                        message = {
                            "preset": "仅适用于 quality 或 highres 预设",
                            "extension": "当前扩展不支持交叉识别",
                            "missing": "请安装完整的 charspot 组件",
                            "invalid": "请检查组件校验和及依赖",
                            "hayai": "请安装或修复 Hayai 及其依赖",
                        }[fallback]
                        print(f"CharSpot 未启用，{message}。", file=sys.stderr)
                    else:
                        print(f"CharSpot · CPU · {mode}（仅日文 Hayai）", file=sys.stderr)
                yield
            finally:
                sys.path.remove(directory)
    finally:
        for key, value in before.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


@contextmanager
def _image_routes(args):
    if (
        getattr(args, "ocr_api", None)
        and getattr(args, "use_profile_images", False)
        and getattr(args, "engine", None) != "direct"
    ):
        raise ValueError("请在 OCR 预设与已保存的图像设置中选择一种。")
    if not getattr(args, "use_profile_images", False) or getattr(
        args, "dry_run", False
    ):
        yield
        return
    if not args.allow_cloud or not args.allow_images:
        raise ValueError("读取漫画图像接口需同时指定 --allow-cloud 和 --allow-images。")
    from .comic_settings import ImageSettings

    recognition_only = getattr(args, "engine", None) == "traditional"
    if recognition_only and args.ocr not in ("cloud_ocr", "vision"):
        raise ValueError("本地 OCR 不需要图像接口。")
    try:
        values = ImageSettings().terminal_routes(recognition_only=recognition_only)
    except ValueError:
        raise ValueError("请先在工作台保存有效的漫画图像接口设置。") from None
    if (
        getattr(args, "vision_model", None)
        and args.vision_model != values["AINIEE_MANGA_VISION_MODEL"]
    ):
        raise ValueError("视觉模型与已保存的漫画配置不一致。")
    args.vision_model = values["AINIEE_MANGA_VISION_MODEL"]
    before = {name: os.environ.get(name) for name in values}
    os.environ.update(values)
    try:
        yield
    finally:
        for name, old in before.items():
            if old is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = old


def _existing(selected=None, job_id=None):
    from ainiee_manga.jobs import summaries
    from ainiee_manga.store import ProjectStore

    for folder in [selected] if selected else runtime.data.glob("*.amproj"):
        project = ProjectStore(folder)
        if job_id:
            from ainiee_manga.jobs import Journal
            from ainiee_manga.errors import DomainError

            try:
                yield project, Journal(project).get(job_id).summary()
            except DomainError as exc:
                if exc.code != "JOB_NOT_FOUND":
                    raise
            continue
        with project.connect() as conn:
            for summary in summaries(conn):
                yield project, summary


def _project(args, source, *, temporary=None):
    from ainiee_manga.cli import _new_project
    from ainiee_manga.store import ProjectStore
    from ainiee_manga.storage import identifier
    from ainiee_manga.assets import is_link

    if is_link(source):
        raise ValueError("不支持链接目录")
    if source.suffix.lower() == ".amproj":
        return ProjectStore(source), False
    key = hashlib.sha256(
        json.dumps([str(source.resolve()), args.source, args.target]).encode()
    ).hexdigest()
    folder = (temporary or runtime.data) / f"cli_{key}.amproj"
    if folder.exists():
        if args.resume or getattr(args, "stage", "run") in {
            "translate",
            "compare",
            "review",
            "audit",
            "fix",
            "extract",
            "render",
        }:
            project = ProjectStore(folder)
            from ainiee_manga.ingest import matches_volume

            if not matches_volume(project, source):
                raise ValueError("原始文件发生变化，请移除 --resume 并创建新工程。")
            return project, True
        folder = (temporary or runtime.data) / f"{identifier('volume')}.amproj"
    _new_project(
        argparse.Namespace(
            source=source,
            project=folder,
            name=source.stem,
            source_language=args.source,
            target_language=args.target,
        )
    )
    return ProjectStore(folder), False


def _options(args, project, previous):
    from ainiee_manga.cli import _parser
    from ainiee_manga import hayai

    if previous:
        opts = previous.options
        plan = opts.language
        if getattr(plan, "ocr_fallback", False) and args.preset == "light":
            raise ValueError("视觉 OCR 复检任务须使用均衡及以上预设续跑。")
        volume = opts.volume_index
        if getattr(args, "ocr", None) and (
            not opts.traditional or opts.traditional.ocr != args.ocr
        ):
            raise ValueError("续跑必须使用原任务的识别方式。")
        if (
            not (plan and plan.ocr_api)
            and getattr(args, "vision_model", None)
            and opts.vision_model != args.vision_model
        ):
            raise ValueError("续跑必须使用原视觉模型。")
        if getattr(args, "local_model", None) and opts.local_model != args.local_model:
            raise ValueError("续跑必须使用原本地模型。")
        if hasattr(args, "engine") and (args.engine == "traditional") != bool(
            opts.traditional
        ):
            raise ValueError("续跑必须使用原任务的翻译方式。")
        if (
            not opts.traditional or opts.traditional.sends_images or getattr(plan, "ocr_fallback", False)
        ) and not args.allow_images:
            raise ValueError("恢复图片任务需要 --allow-images")
        cmd = ["resume", str(project.root), previous.id]
        if getattr(args, "retry_unknown", False):
            cmd.append("--retry-unknown")
        if args.max_calls and args.max_calls != opts.max_calls:
            cmd.extend(["--max-calls", str(args.max_calls)])
    else:
        needs_images = (
            args.engine == "direct"
            or args.ocr in {"vision", "cloud_ocr"}
            or args.stage == "bilingual"
            or args.ocr_api
        )
        if (
            needs_images
            and not args.dry_run
            and not (
                args.allow_images
                and args.allow_cloud
                and (args.vision_model or args.ocr_api)
            )
        ):
            raise ValueError(
                "图像任务需要 --allow-cloud、--allow-images 和 --ocr-api 或 --vision-model。"
            )
        plan, volume = language_cli.plan_for(args, project)
        ocr = (
            "vision"
            if plan.stage == "bilingual"
            else args.ocr
            or (
                "vision"
                if plan.ocr_api and not getattr(plan, "ocr_fallback", False)
                else "hayai"
                if args.engine == "traditional" and hayai.available()
                else "rapidocr"
            )
        )
        if args.engine == "direct":
            ocr = "rapidocr"
        if (
            args.engine != "direct"
            and plan.ocr_api
            and not getattr(plan, "ocr_fallback", False)
            and ocr not in ("vision", "cloud_ocr")
        ):
            raise ValueError("OCR 预设需要 vision 或 cloud_ocr。")
        if plan.stage in {
            "translate",
            "audit",
            "review",
            "compare",
            "fix",
            "render",
            "extract",
        }:
            if plan.ocr_api or args.ocr in ("vision", "cloud_ocr"):
                raise ValueError("复用原稿阶段不应指定云端 OCR。")
            ocr = "rapidocr"
        cmd = [
            "run",
            str(project.root),
            "--engine",
            args.engine,
            "--ocr",
            ocr,
            "--direction",
            args.direction,
        ]
        cmd.extend(["--volume-index", str(volume)])
        if args.page_id:
            cmd.extend(["--page-id", args.page_id])
        if getattr(args, "no_auto_repair", False):
            if args.engine != "traditional":
                raise ValueError("自动修复仅适用于传统漫画任务。")
            cmd.append("--no-auto-repair")
        if args.vision_model:
            cmd.extend(["--vision-model", args.vision_model])
        if args.max_calls:
            cmd.extend(["--max-calls", str(args.max_calls)])
        if args.dry_run:
            preview = _parser().parse_args(cmd)
            preview.language = plan
            return preview
    if args.allow_cloud:
        if not previous and not args.max_calls:
            raise ValueError("请设置每卷阶段调用上限 --max-calls")
        cmd += ["--allow-cloud", "--host-root", str(ROOT)]
        if args.allow_images:
            cmd.append("--allow-images")
    else:
        cmd.append("--local-only")
    parsed = _parser().parse_args(cmd)
    if (not previous and args.engine == "traditional" and args.stage in {"run", "render", "bilingual"}
            and os.environ.get("AINIEE_MANGA_SUPPORTS_QUOTES") == "1"):
        from .comic_settings import japanese_quotes

        parsed.japanese_quotes = japanese_quotes()
    parsed.local_model = getattr(args, "local_model", None)
    parsed.language = plan
    parsed.host_root = ROOT
    if getattr(args, "recheck_plan", None):
        parsed.ocr_recheck = args.recheck_plan.model_dump(exclude_none=True)
        parsed.allow_recheck = args.allow_ocr_recheck
        parsed.recheck_service = args.recheck_service
    language_cli.bind_vision(parsed, plan, args)
    return parsed


def _process(args, project, previous=None):
    from ainiee_manga.delivery import deliver
    from ainiee_manga.jobs import FINISHED
    from ainiee_manga.mode_cli import execute

    if previous and previous.status in FINISHED:
        if previous.options.until != "review":
            return previous.summary()
        job_id = previous.id
    else:
        opts = _options(args, project, previous)
        key = (
            previous.options.local_model
            if previous
            else getattr(opts, "local_model", None)
        )
        if key:
            from .comic_gguf import LocalTranslator

            opts.local_translator = LocalTranslator(key, args.model_root)
            try:
                result = execute(project, opts)
            finally:
                opts.local_translator.close()
        else:
            result = execute(project, opts)
        if (
            not result.get("dry_run")
            and result.get("id")
            and result.get("status") in FINISHED
        ):
            from ainiee_manga.jobs import Journal

            job = Journal(project).get(result["id"])
            if (
                job.options.until != "review"
                or job.pages != project.metadata().page_order
            ):
                return language_cli.result_for(project, job.id)
        if (
            result.get("dry_run")
            or result["status"] not in FINISHED
            or (previous and previous.options.until != "review")
        ):
            return result
        job_id = result["id"]
    folder = (args.output or runtime.home / "exports") / job_id
    if folder.exists() and previous and previous.status in FINISHED:
        data = json.loads((folder / "report.json").read_text(encoding="utf-8"))
        if (
            data["job_id"] != job_id
            or data["project_id"] != project.project_id
            or data["revision"] != project.metadata().revision
            or not (folder / "volume.cbz").is_file()
        ):
            raise ValueError("导出版本已变化，请用 -o 指定新的输出目录。")
    else:
        data = deliver(project, job_id, folder)
    return {**data, **language_cli.result_for(project, job_id), "output": str(folder)}


def _volume(args, source):
    from ainiee_manga.jobs import Journal, summaries

    if args.resume and args.stage != "run":
        raise ValueError("切换语言阶段请新建任务；续跑沿用原设置。")
    if args.engine == "direct" and (
        args.local_model or args.ocr or args.direction != "auto"
    ):
        raise ValueError(
            "一键直出使用视觉和图像编辑服务，不能指定传统 OCR、本地翻译模型或排版方向。"
        )
    if args.dry_run:
        with tempfile.TemporaryDirectory(prefix="ainiee-preview-") as tmp:
            project, _ = _project(args, source, temporary=Path(tmp))
            return _process(args, project)
    if args.allow_cloud and not args.resume and not args.max_calls:
        raise ValueError("请设置每卷阶段调用上限 --max-calls")
    if args.local_model and args.allow_cloud:
        raise ValueError("不能同时指定 --local-model 和 --allow-cloud。")
    project, reused = _project(args, source)
    previous = None
    if reused or args.resume:
        with project.connect() as conn:
            jobs = summaries(conn)
        if jobs:
            journal = Journal(project)
            previous = journal.get(jobs[0]["id"])
            order = project.metadata().page_order
            if getattr(previous.options, "region_id", None) or getattr(
                previous.options, "mark_id", None
            ):
                volumes = (
                    journal.get(j["id"]) for j in jobs if j["status"] == "paused"
                )
                matches = [
                    j
                    for j in volumes
                    if j.options.until == "review" and j.pages == order
                ]
                if len(matches) == 1:
                    previous = matches[0]
            if previous.pages != order or previous.options.until != "review":
                raise ValueError("最近的任务不是整卷渲染，请指定任务 ID 或重新运行。")
    return _process(args, project, previous)


def _print(data, machine=False):
    if machine or "pages" not in data:
        print(json.dumps(data, ensure_ascii=False))
        return
    print(
        f"{data['job_id']}  共 {len(data['pages'])} 页，建议精修 {data['warnings']} 页，保留原图 {data['originals']} 页"
    )
    if data.get("devices"):
        print("实际设备", " / ".join(f"{name} · {device}" for name, device in data["devices"].items()))
    for page in data["pages"]:
        if page["issues"]:
            name = json.dumps(page["filename"], ensure_ascii=False)
            state = "保留原图" if page["state"] == "original" else "保留译图"
            print(
                f"  {page['number']:04}  {name}  {state}  {', '.join(page['issues'])}"
            )
    if "output" in data:
        print("输出目录", data["output"])
    if "project" in data:
        print("可编辑工程", data["project"])
    if data["warnings"] or data["originals"]:
        print("可在 GUI / WebUI 的漫画翻译页打开工程，按上述页码精修。")


def _import_project(source):
    from ainiee_manga.store import ProjectStore
    from ainiee_manga.snapshot import snapshot_project
    from ainiee_manga.assets import is_link
    from ModuleFolders.Service.Agent.ExternalAgentWriterLease import _interprocess_lock

    if source.suffix.lower() != ".amproj" or not source.is_dir() or is_link(source):
        raise ValueError("请选择可信的 .amproj 工程目录。")
    project = ProjectStore(source)
    with _interprocess_lock(runtime.data):
        runtime.data.mkdir(parents=True, exist_ok=True)
        for folder in runtime.data.glob("*.amproj"):
            if ProjectStore(folder).project_id == project.project_id:
                if folder.resolve() == source.resolve():
                    return folder
                raise ValueError("工作台已包含同 ID 工程，无法覆盖。")
        destination = runtime.data / f"{project.project_id}.amproj"
        snapshot_project(project, destination)
        return destination


def _tasks(args):
    from ainiee_manga.jobs import Journal
    from ainiee_manga.delivery import report_for
    from ainiee_manga.errors import DomainError
    from ainiee_manga.ingest import _natural_key
    from ainiee_manga.assets import is_link

    if args.command in {"run", "resume"}:
        language_cli.check_recheck(args)
    if args.command in {"apply", "results", "original", "merge"}:
        _print(language_cli.artifacts(args))
        return 0
    if args.command == "import-project":
        _print({"project": str(_import_project(args.project))})
        return 0
    if args.command in {"run", "batch"}:
        if is_link(args.input):
            raise ValueError("不支持链接目录")
        if (
            args.output
            and args.input.is_dir()
            and args.output.resolve().is_relative_to(args.input.resolve())
        ):
            raise ValueError("请将输出目录放在输入目录之外。")
        sources = [args.input]
        if args.command == "batch":
            sources = sorted(
                (
                    f
                    for f in args.input.iterdir()
                    if not is_link(f)
                    and not f.name.startswith(".")
                    and (f.is_dir() or f.suffix.lower() in {".zip", ".cbz"})
                ),
                key=lambda f: _natural_key(f.name),
            )
            if not sources:
                raise ValueError("未找到可处理的卷")
        failed = False
        first = args.volume_index
        for index, source in enumerate(sources):
            if first is not None or args.command == "batch":
                args.volume_index = (first if first is not None else 1) + index
            try:
                _print(_volume(args, source), args.json)
            except (OSError, ValueError, DomainError) as exc:
                failed = True
                _print(
                    dict(
                        volume=source.name,
                        error=getattr(exc, "code", type(exc).__name__),
                        message=str(exc)
                        if type(exc) is ValueError
                        else "新稿请指定 --local-model，或用 --allow-cloud 和 --max-calls 授权文本服务。"
                        if getattr(exc, "code", "") == "CLOUD_DISABLED"
                        else "",
                        details=getattr(exc, "details", {}),
                    )
                )
                if getattr(exc, "code", "") in {
                    "OUTCOME_UNKNOWN",
                    "CANCELLED",
                    "PAUSED",
                    "TERMINATED",
                    "RATE_LIMITED",
                    "BUDGET_EXHAUSTED",
                }:
                    break
        return int(failed)
    if not args.job_id:
        _print([dict(j, project=p.root.name) for p, j in _existing(args.project)])
        return 0
    for project, summary in _existing(args.project, args.job_id):
        if summary["id"] == args.job_id:
            journal = Journal(project)
            if args.command in {"cancel", "pause", "terminate"}:
                if args.command == "cancel":
                    journal.cancel(args.job_id)
                elif hasattr(journal, "control"):
                    journal.control(args.job_id, args.command)
                else:
                    raise ValueError("暂停和终止需要 0.8.0 或更高版本的漫画扩展。")
                data = {args.command + "_requested": True, "id": args.job_id}
            elif args.command == "report":
                data = report_for(project, args.job_id)[2]
            elif args.command == "resume":
                data = _process(args, project, journal.get(args.job_id))
            else:
                data = summary
            _print(data, args.json)
            return 0
    raise ValueError("没有找到任务，请核对任务 ID")


def main(argv):
    if not argv:
        from .comic_terminal import interactive

        return interactive()
    from ModuleFolders.Service.TaskRuntime.jobs import JobFailure

    try:
        if argv[0] in _EXTENSION_COMMANDS:
            with _extension("cpu"):
                from ainiee_manga import __version__
                from ainiee_manga.cli import main as extension_main
                from .comic_runtime import compatible

                if argv[0] in _OCR_REVIEW_COMMANDS and not compatible(__version__, "0.15.0"):
                    raise ValueError("识别复核需要 0.15.0 或更高版本的漫画扩展。")
                return extension_main(argv)
        args = parser().parse_args(argv)
        if args.command == "presets":
            from .comic_settings import ImageSettings

            options = ImageSettings().options
            _print(
                {
                    k: options[k]
                    for k in ("presets", "rules_profiles", "rules_profile", "text_api")
                }
            )
            return 0
        if args.command == "install" and (args.wheel or args.sha256):
            if not args.wheel or not args.sha256:
                raise ValueError("本地安装必须同时指定 --wheel 和 --sha256。")
            _print(runtime.install_local(args.wheel, args.sha256).value)
            return 0
        if args.command in {"install", "prepare"}:
            from ModuleFolders.Service.TaskRuntime.GuiUpdateService import (
                get_gui_update_service,
            )

            settings = get_gui_update_service().preferences()
            from .comic_models import install

            def notify(event):
                print(
                    event.get("message", ""),
                    event.get("stage", ""),
                    event.get("completed", ""),
                    file=sys.stderr,
                )

            result = None
            if args.command == "prepare" and not args.repair:
                try:
                    result = runtime.verify()
                except JobFailure:
                    result = None
            if not result:
                result = runtime.install(
                    settings["channel"], settings["source"], Event(), notify
                )
            _print(result.value)
            if args.command == "prepare":
                for name in [args.preset] + (["gpu"] if args.gpu else []):
                    _print(
                        install(
                            runtime.home,
                            name,
                            Event(),
                            notify,
                            action="repair" if args.repair else "install",
                        ).value
                    )
            return 0
        if args.command in {"doctor", "models"}:
            from .comic_models import manage

            if getattr(args, "action", None) == "remove" and not args.yes:
                raise ValueError("请指定组件名和 --yes 确认移除。")
            return manage(args, runtime, Event())
        with (
            _image_routes(args),
            _extension(
                getattr(args, "device", "auto"), getattr(args, "preset", DEFAULT_PRESET),
                getattr(args, "hayai_precision", "int8"),
                getattr(args, "charspot_mode", "off"),
            ),
        ):
            from ainiee_manga.errors import DomainError

            try:
                return _tasks(args)
            except DomainError as exc:
                _print(dict(error=exc.code, details=exc.details))
                return 1
    except ConfigConflictError:
        print("规则档案已发生变化，请重新预览。", file=sys.stderr)
        return 1
    except (ValueError, OSError, JobFailure) as exc:
        print(
            str(exc)
            if type(exc) is ValueError or isinstance(exc, JobFailure)
            else type(exc).__name__,
            file=sys.stderr,
        )
        return 1
