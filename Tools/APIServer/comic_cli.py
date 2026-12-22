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
from ModuleFolders.Infrastructure.MangaModelCatalog import BUNDLES, DEFAULT_PRESET, model_environment

from .comic_runtime import runtime, verified_package
from .comic_worker import unpack_worker

ROOT = Path(__file__).resolve().parents[2]


def parser():
    cli = argparse.ArgumentParser(prog="ainiee manga")
    commands = cli.add_subparsers(dest="command", required=True)
    commands.add_parser("doctor")
    for command in ("layout", "blend"):
        commands.add_parser(command, add_help=False).add_argument("arguments", nargs=argparse.REMAINDER)
    commands.add_parser("install", help="install the verified extension from the selected release channel")
    models = commands.add_parser("models")
    models.add_argument("action", choices=["list", "install", "verify"])
    models.add_argument("name", nargs="?")
    models.add_argument("--offline", type=Path)
    models.add_argument("--source", choices=["upstream", "mirror"], default="mirror")
    for name in ("run", "batch", "resume", "report", "status", "cancel", "pause", "terminate"):
        p = commands.add_parser(name)
        p.add_argument("--json", action="store_true")
        if name in {"run", "batch"}:
            p.add_argument("input", type=Path)
            p.add_argument("-s", "--source", default="auto")
            p.add_argument("-t", "--target", default="Chinese")
            p.add_argument("--resume", action="store_true")
            p.add_argument("--ocr", choices=["rapidocr", "hayai", "cloud_ocr", "vision"])
            p.add_argument("--engine", choices=["traditional", "direct"], default="traditional")
            p.add_argument("--vision-model")
            p.add_argument("--direction", choices=["auto", "vertical", "horizontal"], default="auto")
            p.add_argument("--no-auto-repair", action="store_true", help="关闭传统漫画的本地自动修复")
            p.add_argument("--dry-run", action="store_true")
            p.add_argument("--local-model", choices=["index-q4", "hymt-q4", "index-q6", "hymt-q6"])
            p.add_argument("--model-root", type=Path)
        else:
            p.add_argument("--project", type=Path)
            p.add_argument("job_id", nargs="?" if name == "status" else None)
        if name in {"run", "batch", "resume"}:
            p.add_argument("-o", "--output", type=Path, help="parent directory for new delivery folders")
            p.add_argument("--device", choices=["auto", "cpu", "cuda"], default="auto")
            p.add_argument("--preset", choices=tuple(BUNDLES), default=DEFAULT_PRESET)
            p.add_argument(
                "--allow-cloud", action="store_true", help="authorize sending text to the active API"
            )
            p.add_argument(
                "--allow-images", action="store_true", help="also authorize the selected image services"
            )
            p.add_argument("--max-calls", type=int, help="stage budget per volume, including retries")
            if name == "resume":
                p.add_argument("--retry-unknown", action="store_true")
                p.add_argument("--model-root", type=Path)
    return cli


@contextmanager
def _extension(device, preset=DEFAULT_PRESET):
    os.environ.update(model_environment(preset, device))
    device = os.environ["AINIEE_MANGA_DEVICE"]
    with unpack_worker(verified_package(runtime), runtime.data, device) as directory:
        os.environ["AINIEE_MANGA_MANAGED_ROOT"] = str(ROOT)
        sys.path.insert(0, directory)
        try:
            if not (Path(directory) / "ainiee_manga/delivery.py").is_file():
                raise ValueError("需要 0.6.0 或更高版本漫画扩展，请在工作台更新。")
            yield
        finally:
            sys.path.remove(directory)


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
    key = hashlib.sha256(json.dumps([str(source.resolve()), args.source, args.target]).encode()).hexdigest()
    folder = (temporary or runtime.data) / f"cli_{key}.amproj"
    if folder.exists():
        if args.resume:
            project = ProjectStore(folder)
            from ainiee_manga.ingest import matches_volume

            if not matches_volume(project, source):
                raise ValueError("原始文件发生变化，请移除 --resume 并创建新工程。")
            return project, True
        folder = runtime.data / f"{identifier('volume')}.amproj"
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
        if getattr(args, "ocr", None) and (not opts.traditional or opts.traditional.ocr != args.ocr):
            raise ValueError("续跑必须使用原任务的识别方式。")
        if getattr(args, "vision_model", None) and opts.vision_model != args.vision_model:
            raise ValueError("续跑必须使用原视觉模型。")
        if getattr(args, "local_model", None) and opts.local_model != args.local_model:
            raise ValueError("续跑必须使用原本地模型。")
        if hasattr(args, "engine") and (args.engine == "traditional") != bool(opts.traditional):
            raise ValueError("续跑必须使用原任务的翻译方式。")
        if (not opts.traditional or opts.traditional.sends_images) and not args.allow_images:
            raise ValueError("恢复图片任务需要 --allow-images")
        cmd = ["resume", str(project.root), previous.id]
        if getattr(args, "retry_unknown", False):
            cmd.append("--retry-unknown")
        if args.max_calls and args.max_calls != opts.max_calls:
            cmd.extend(["--max-calls", str(args.max_calls)])
    else:
        ocr = args.ocr or ("hayai" if args.engine == "traditional" and hayai.available() else "rapidocr")
        if args.engine == "direct" or ocr in {"vision", "cloud_ocr"}:
            if not args.dry_run and not (args.allow_images and args.allow_cloud and args.vision_model):
                raise ValueError("图片任务需要 --allow-cloud --allow-images --vision-model")
        cmd = ["run", str(project.root), "--engine", args.engine, "--ocr", ocr, "--direction", args.direction]
        if getattr(args, "no_auto_repair", False):
            if args.engine != "traditional":
                raise ValueError("自动修复仅适用于传统漫画任务。")
            cmd.append("--no-auto-repair")
        if args.vision_model:
            cmd.extend(["--vision-model", args.vision_model])
        if args.max_calls:
            cmd.extend(["--max-calls", str(args.max_calls)])
        if args.dry_run:
            return _parser().parse_args(cmd)
    if args.allow_cloud:
        if not previous and not args.max_calls:
            raise ValueError("请设置每卷阶段调用上限 --max-calls")
        cmd += ["--allow-cloud", "--host-root", str(ROOT)]
        if args.allow_images:
            cmd.append("--allow-images")
    else:
        cmd.append("--local-only")
    parsed = _parser().parse_args(cmd)
    parsed.local_model = getattr(args, "local_model", None)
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
        key = previous.options.local_model if previous else getattr(opts, "local_model", None)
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
    return {**data, "output": str(folder), "project": str(project.root)}


def _volume(args, source):
    from ainiee_manga.jobs import Journal, summaries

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
            if getattr(previous.options, "region_id", None) or getattr(previous.options, "mark_id", None):
                volumes = (journal.get(j["id"]) for j in jobs if j["status"] == "paused")
                matches = [j for j in volumes if j.options.until == "review" and j.pages == order]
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
    for page in data["pages"]:
        if page["issues"]:
            name = json.dumps(page["filename"], ensure_ascii=False)
            state = "保留原图" if page["state"] == "original" else "保留译图"
            print(f"  {page['number']:04}  {name}  {state}  {', '.join(page['issues'])}")
    if "output" in data:
        print("输出目录", data["output"])
    if data["warnings"] or data["originals"]:
        print("可在 GUI / WebUI 的漫画翻译页打开工程，按上述页码精修。")


def _tasks(args):
    from ainiee_manga.jobs import Journal
    from ainiee_manga.delivery import report_for
    from ainiee_manga.errors import DomainError
    from ainiee_manga.ingest import _natural_key
    from ainiee_manga.assets import is_link

    if args.command in {"run", "batch"}:
        if is_link(args.input):
            raise ValueError("不支持链接目录")
        if args.output and args.input.is_dir() and args.output.resolve().is_relative_to(args.input.resolve()):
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
        for source in sources:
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
        if argv[0] in {"layout", "blend"}:
            with _extension("cpu"):
                from ainiee_manga.cli import main as extension_main

                return extension_main(argv)
        args = parser().parse_args(argv)
        if args.command == "install":
            from ModuleFolders.Service.TaskRuntime.GuiUpdateService import get_gui_update_service

            settings = get_gui_update_service().preferences()
            result = runtime.install(
                settings["channel"],
                settings["source"],
                Event(),
                lambda event: print(
                    event.get("stage", ""), event.get("downloaded_bytes", ""), file=sys.stderr
                ),
            )
            _print(result.value)
            return 0
        if args.command in {"doctor", "models"}:
            from .comic_models import manage

            return manage(args, runtime, Event())
        with _extension(getattr(args, "device", "auto"), getattr(args, "preset", DEFAULT_PRESET)):
            from ainiee_manga.errors import DomainError

            try:
                return _tasks(args)
            except DomainError as exc:
                _print(dict(error=exc.code, details=exc.details))
                return 1
    except (ValueError, OSError, JobFailure) as exc:
        print(
            str(exc) if type(exc) is ValueError or isinstance(exc, JobFailure) else type(exc).__name__,
            file=sys.stderr,
        )
        return 1
