"""CLI language options are job-scoped and never modify the active profile."""

import json
from pathlib import Path

STAGES = (
    "run",
    "ocr",
    "translate",
    "bilingual",
    "review",
    "compare",
    "audit",
    "fix",
    "extract",
    "render",
)


def add_commands(commands):
    commands.add_parser("presets", help="列出可选的 API 预设与规则档案 ID")
    merge = commands.add_parser(
        "merge", help="预览提取候选合并，使用 --confirm 及预览签名确认写入"
    )
    merge.add_argument("project", type=Path)
    merge.add_argument("job_id")
    merge.add_argument("--rules-profile", required=True)
    merge.add_argument("--confirm", help="上一次预览返回的校验值")
    for action in ("apply", "results", "original"):
        cmd = commands.add_parser(action)
        cmd.add_argument("project", type=Path)
        if action != "original":
            cmd.add_argument("job_id")
        if action != "results":
            cmd.add_argument("page_id")
        if action == "apply":
            cmd.add_argument("--item", action="append")
            cmd.add_argument("--yes", action="store_true", required=True)
        else:
            cmd.add_argument("-o", "--output", type=Path, required=True)
            if action == "results":
                cmd.add_argument(
                    "--rules", action="store_true", help="仅写出可导入的候选术语和角色"
                )


def add_flags(p):
    p.add_argument("--stage", choices=STAGES, default="run")
    for name in (
        "ocr-api",
        "text-api",
        "review-api",
        "visual-api",
        "rules-profile",
        "series",
        "page-id",
    ):
        p.add_argument("--" + name)
    p.add_argument("--volume-index", type=int)
    p.add_argument("--glossary", action="store_true", default=None)
    p.add_argument("--no-glossary", action="store_false", dest="glossary", default=None)
    p.add_argument("--no-consistency", action="store_true")
    p.add_argument(
        "--rag",
        action="store_true",
        default=None,
        help="用主程序 RAG 插件检索匹配的原译文",
    )
    p.add_argument(
        "--tools",
        action="store_true",
        default=None,
        help="启用 OpenAI 工具调用的剧情与角色记忆",
    )
    p.add_argument("--refresh-ocr", action="store_true")
    p.add_argument(
        "--ocr-fallback", action="store_true",
        help="将本地 OCR 未读出的文字裁图交给 --ocr-api 复检",
    )
    p.add_argument("--auto-review", action="store_true")
    p.add_argument("--item", action="append")
    p.add_argument(
        "--estimate",
        action="append",
        default=[],
        metavar="ROLE=PRICE",
        help="每次阶段调用的估算单价",
    )


def add_recheck_flags(parser):
    group = parser.add_argument_group("高清检测与修复 · 疑难框预检（不发送图片或调用云端）")
    group.add_argument("--ocr-recheck", choices=("local", "cloud"))
    group.add_argument("--recheck-model", help="本地 Qwen3-VL-8B-Instruct-Q4_K_M 或所选预设的模型名")
    group.add_argument("--recheck-api", help="独立 OCR 预设 ID，与旧补录分开")
    group.add_argument("--recheck-scope", choices=("crop", "panel", "page"))
    group.add_argument("--recheck-per-page", type=int, help="每页上限，0 至 3 框")
    group.add_argument("--recheck-max-calls", type=int, help="本卷预检额度，含重试，受 --max-calls 限制")
    group.add_argument("--allow-ocr-recheck", action="store_true", help="仅确认本次预检，恢复时须再次确认")


def check_recheck(args):
    fields = ("ocr_recheck", "recheck_api", "recheck_model", "recheck_scope", "recheck_per_page", "recheck_max_calls")
    if not getattr(args, "allow_ocr_recheck", False) and not any(getattr(args, k, None) is not None for k in fields):
        return
    try:
        from ainiee_manga import ocr_recheck
    except ImportError:
        raise ValueError("疑难框预检需要 0.16.0 或更高版本的漫画扩展。") from None
    from .comic_settings import ImageSettings, RecheckPlan

    if (getattr(args, "dry_run", False) or getattr(args, "engine", "traditional") != "traditional"
            or getattr(args, "stage", "run") not in ("run", "ocr")
            or getattr(args, "ocr", None) in ("vision", "cloud_ocr")
            or (getattr(args, "ocr_api", None) and not args.ocr_fallback)
            or (args.command == "run" and not args.max_calls and not args.resume)):
        raise ValueError("疑难框预检限本地 OCR 任务，新建时须指定 --max-calls。")
    try:
        plan = RecheckPlan(provider=args.ocr_recheck, api=args.recheck_api, model=args.recheck_model,
                           scope=args.recheck_scope, per_page=args.recheck_per_page, max_calls=args.recheck_max_calls)
    except ValueError:
        raise ValueError("请明确指定预检方式、模型、图像范围、每页和每卷额度。") from None
    plan.check(preset=args.preset, supported=ocr_recheck.available(), confirmed=args.allow_ocr_recheck,
               total=args.max_calls, cloud=args.allow_cloud, images=args.allow_images)
    args.recheck_plan = plan
    args.recheck_service = plan.service_identity(ImageSettings()) if plan.provider == "cloud" else None


def plan_for(args, project):
    from ainiee_manga.language import LanguagePlan, preferences

    saved = preferences(project)
    options = saved.get("language", {})
    costs = {}
    for spec in args.estimate:
        name, price = spec.split("=", 1)
        costs[name] = float(price)
    volume = args.volume_index or saved.get("volume_index", 1)
    if not 1 <= volume <= 1000000 or args.volume_index == 0:
        raise ValueError("卷号须为 1 至 1000000。")
    fallback = getattr(args, "ocr_fallback", False)
    if fallback and (
        args.preset == "light"
        or args.engine != "traditional"
        or args.stage not in {"run", "ocr"}
        or args.ocr not in {None, "rapidocr", "hayai"}
        or not args.ocr_api
    ):
        raise ValueError("视觉 OCR 复检需要均衡及以上预设、本地 OCR 和 --ocr-api。")
    plan = LanguagePlan(
        stage=args.stage,
        ocr_api=args.ocr_api,
        text_api=args.text_api,
        review_api=args.review_api,
        visual_api=args.visual_api,
        rules_profile=args.rules_profile or options.get("rules_profile"),
        glossary=args.glossary
        if args.glossary is not None
        else options.get("glossary"),
        series=args.series,
        consistency=not args.no_consistency,
        tools=args.tools,
        rag=args.rag,
        refresh_ocr=args.refresh_ocr,
        auto_review=args.auto_review,
        affected=args.item or [],
        cost_per_call=costs,
        **({"ocr_fallback": True} if fallback else {}),
    )
    if args.stage != "run" and args.engine != "traditional":
        raise ValueError("语言阶段使用传统链路。")
    if args.local_model and (
        args.text_api or plan.stage not in {"translate", "run", "compare"}
    ):
        raise ValueError("本地翻译与文本 API 预设不能同时指定。")
    return plan, volume


def bind_vision(parsed, plan, args):
    from ainiee_manga.providers import VisionService
    from .comic_settings import ImageSettings

    if not plan or not (plan.ocr_api or plan.visual_api):
        return
    if not args.allow_images or not args.allow_cloud:
        raise ValueError("云端图片处理必须指定 --allow-cloud 和 --allow-images。")
    settings = ImageSettings()
    if plan.ocr_api:
        parsed.vision_service = VisionService(**settings.vision_preset(plan.ocr_api))
        parsed.vision_model = parsed.vision_service.model
    if plan.visual_api:
        parsed.visual_service = VisionService(**settings.vision_preset(plan.visual_api))


def result_for(project, job_id):
    from collections import Counter

    from ainiee_manga.jobs import Journal

    detail = Journal(project).details(job_id)
    counts = Counter()
    preflights = Counter()
    warnings = {}
    for page_id, row in detail["results"].items():
        if report := row.get("ocr_preflight"):
            preflights[report["status"]] += 1
            counts["review_planned"] += report["planned"]
        counts.update(row.get("ocr_counts", {}))
        if issues := [code for code in row.get("issues", []) if code.startswith("ocr_")]:
            warnings[page_id] = issues
    return {
        "job_id": job_id,
        "status": detail["status"],
        "project": str(project.root),
        **({"devices": detail["devices"]} if detail.get("devices") else {}),
        **({"ocr_counts": dict(counts)} if counts else {}),
        **({"ocr_preflight": dict(preflights)} if preflights else {}),
        **({"ocr_warnings": warnings} if warnings else {}),
        "usage": detail["usage"],
        "pages_processed": len(detail["results"]),
        "conflicts": sum(
            len(row.get("conflicts", [])) for row in detail["results"].values()
        ),
        "terms": sum(len(row.get("terms", [])) for row in detail["results"].values()),
    }


def extracted_rules(detail):
    rows = list(detail["results"].values())
    terms = {(t["src"], t["dst"]): t for row in rows for t in row.get("terms", [])}
    characters = [c for row in rows for c in row.get("characters", [])]
    if not terms and not characters:
        raise ValueError("任务没有候选术语或角色。")
    return dict(
        prompt_dictionary_data=list(terms.values()), characterization_data=characters
    )


def merge_candidates(args, detail):
    from ModuleFolders.Service.TaskRuntime import review
    from Tools.APIServer.review_contracts import RulesImportRequest
    from ainiee_manga.planning import digest

    if (
        detail["status"] not in {"completed", "needs_review"}
        or (detail["options"].get("language") or {}).get("stage") != "extract"
    ):
        raise ValueError("请选择已完成的术语提取任务。")
    baseline = review.preview_rules(rules_profile=args.rules_profile)
    payload = RulesImportRequest(
        rules_profile=args.rules_profile,
        rules=extracted_rules(detail),
        expected_revision=baseline["revision"],
        merge=dict(
            enabled=True,
            new=True,
            replace=False,
            source_label="Manga",
            source_volume=detail["options"]["volume_index"],
        ),
    )
    preview = review.preview_rules_import(payload)
    signature = digest([args.job_id, payload.model_dump(), preview["summary"]])
    if not args.confirm:
        return dict(
            summary=preview["summary"],
            confirm=signature,
            rules_profile=args.rules_profile,
        )
    if args.confirm != signature:
        raise ValueError("预览已过期或选择发生变化，请重新预览。")
    return review.import_rules(payload)


def artifacts(args):
    from ainiee_manga.jobs import Journal, exclusive
    from ainiee_manga.language import saved_transcript
    from ainiee_manga.language_session import accept_proposal
    from ainiee_manga.store import ProjectStore
    from ainiee_manga.export import _output_path

    project = ProjectStore(args.project)
    if args.command == "merge":
        return merge_candidates(args, Journal(project).details(args.job_id))
    if args.command == "apply":
        with exclusive(project):
            job = Journal(project).get(args.job_id)
            return {"revision": accept_proposal(project, job, args.page_id, args.item)}
    if args.command == "original":
        transcript = saved_transcript(project, project.page(args.page_id))
        if not transcript:
            raise ValueError("没有已保存的原文。")
        value = transcript.model_dump()
    else:
        value = Journal(project).details(args.job_id)
        if args.rules:
            value = extracted_rules(value)
    target = _output_path(project.root, args.output)
    if target.suffix.lower() != ".json":
        raise ValueError("请选择新的 JSON 路径。")
    with target.open("x", encoding="utf-8") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)
    return {"output": str(target)}
