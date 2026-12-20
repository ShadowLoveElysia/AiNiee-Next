"""
命令行非交互运行模块
从 ainiee_cli.py 分离
"""
import os
import re
import time

from rich.console import Console

from ModuleFolders.Base.Base import Base
from ModuleFolders.Infrastructure.MangaFeatureGuard import MANGA_RETIRED_MESSAGE, manga_request_detected
from ModuleFolders.Infrastructure.TaskConfig.PolishingMode import normalize_polishing_mode
from ModuleFolders.Infrastructure.TaskConfig.TaskType import TaskType
from ModuleFolders.Infrastructure.TaskContract import (
    MANGA_ENGINE_FIELDS, MANGA_DEVICE_FIELDS, MANGA_FLAG_FIELDS,
    TaskContractError,
    TaskSpec,
    select_task_contract_fields,
)


console = Console()

def normalize_cli_task_args(args) -> TaskSpec:
    """通过共享协议校验 CLI 参数，并把规范值写回命名空间。"""
    payload = select_task_contract_fields(vars(args))
    spec = TaskSpec.from_mapping(payload)

    for field_name in (
        "input_path",
        "execution_mode",
        "output_path",
        "profile",
        "rules_profile",
        "source_lang",
        "target_lang",
        "project_type",
        "resume",
        "queue_file",
        "platform",
        "model",
        "api_url",
        "api_key",
        "threads",
        "retry",
        "timeout",
        "rounds",
        "pre_lines",
        "think_depth",
        "thinking_budget",
        "polish_mode",
        "manga",
        "runtime_overrides",
        "step_overrides",
        "strict_export", "glossary_impact", "glossary_impact_suggestions", "export_format",
        "output_policy", "output_policy_confirmed",
        "workflow_steps", "workflow_file",
        *MANGA_ENGINE_FIELDS, *MANGA_DEVICE_FIELDS, *MANGA_FLAG_FIELDS,
    ):
        setattr(args, field_name, getattr(spec, field_name))
    args.task = spec.task_type
    args.lines = spec.lines_limit
    args.tokens = spec.tokens_limit
    args.failover = (
        None if spec.failover is None else "on" if spec.failover else "off"
    )
    return spec


def normalize_cli_path(path: str) -> str:
    raw_path = str(path or "").strip().strip('"').strip("'")
    if not raw_path:
        return ""
    if os.name != "nt":
        normalized = raw_path.replace("\\", "/")
        drive_match = re.match(r"^([A-Za-z]):/(.*)$", normalized)
        if drive_match:
            drive = drive_match.group(1).lower()
            rest = drive_match.group(2)
            raw_path = os.path.join("/mnt", drive, rest)
    return os.path.abspath(os.path.expanduser(raw_path))


def _skills_task_argument_names(args) -> list[str]:
    """Return task arguments that have no meaning in Skills server mode."""
    candidates = (
        ("input_path", "input_path"),
        ("output_path", "--output"),
        ("profile", "--profile"),
        ("rules_profile", "--rules-profile"),
        ("queue_file", "--queue-file"),
        ("source_lang", "--source"),
        ("target_lang", "--target"),
        ("project_type", "--type"),
        ("resume", "--resume"),
        ("strict_export", "--strict-export"),
        ("export_format", "--export-format"),
        ("output_policy", "--output-policy"),
        ("output_policy_confirmed", "--output-policy-confirmed"),
        ("glossary_impact", "--glossary-impact"),
        ("glossary_impact_suggestions", "--glossary-impact-suggestions"),
        ("workflow_steps", "--workflow-steps"),
        ("non_interactive", "--yes"),
        ("threads", "--threads"),
        ("retry", "--retry"),
        ("rounds", "--rounds"),
        ("timeout", "--timeout"),
        ("polish_mode", "--polish-mode"),
        ("platform", "--platform"),
        ("model", "--model"),
        ("api_url", "--api-url"),
        ("api_key", "--api-key"),
        ("think_depth", "--think-depth"),
        ("thinking_budget", "--thinking-budget"),
        ("failover", "--failover"),
        ("web_mode", "--web-mode"),
        ("manga", "--manga"),
        ("manga_strict_models", "--manga-strict-models"),
        ("manga_allow_fallback", "--manga-allow-fallback"),
        ("manga_runtime_check", "--manga-runtime-check"),
        ("manga_ocr_engine", "--manga-ocr-engine"),
        ("manga_detect_engine", "--manga-detect-engine"),
        ("manga_segment_engine", "--manga-segment-engine"),
        ("manga_inpaint_engine", "--manga-inpaint-engine"),
        ("manga_runtime_device", "--manga-runtime-device"),
        ("manga_detect_device", "--manga-detect-device"),
        ("manga_ocr_device", "--manga-ocr-device"),
        ("manga_inpaint_device", "--manga-inpaint-device"),
        ("mcp", "--mcp"),
        ("mcp_stdio", "--mcp-stdio"),
        ("mcp_http", "--mcp-http"),
        ("lines", "--lines"),
        ("tokens", "--tokens"),
        ("pre_lines", "--pre-lines"),
        ("_task_api_key_ephemeral", "AINIEE_WEB_TASK_API_KEY"),
        ("multi_book", "--multi-book"),
        ("batch_input", "--batch-input"),
        ("batch_manifest", "--batch-manifest"),
        ("batch_resume", "--batch-resume"),
        ("batch_volumes", "--batch-volumes"),
        ("max_parallel_books", "--max-parallel-books"),
        ("batch_book_policy", "--batch-book-policy"),
        ("batch_risk_policy", "--batch-risk-policy"),
        ("batch_risk_confirmed", "--batch-risk-confirmed"),
        ("batch_incremental_policy", "--batch-incremental-policy"),
        ("batch_confirm", "--batch-confirm"),
        ("batch_preflight_only", "--batch-preflight-only"),
        ("batch_enqueue", "--batch-enqueue"),
    )
    invalid = []
    for attribute, label in candidates:
        value = getattr(args, attribute, None)
        if value not in (None, False, "", [], {}):
            invalid.append(label)
    transport = getattr(args, "mcp_transport", "stdio")
    if transport not in (None, "", "stdio"):
        invalid.append("--mcp-transport")
    return invalid


class CommandModeRunner:
    """CLI 非交互模式任务分发。"""

    def __init__(self, host):
        self.host = host

    def run(self, args):
        if manga_request_detected(vars(args)):
            console.print(MANGA_RETIRED_MESSAGE, style="red", markup=False)
            return 2

        if str(getattr(args, "task", "") or "").strip().lower() == "agent":
            from ModuleFolders.Service.Agent.AgentFacade import AgentFacade
            import json
            events = []
            facade = AgentFacade(event_sink=events.append)
            input_path = getattr(args, "input_path", None)
            if not input_path:
                console.print("[red]Error: input_path is required for agent.[/red]")
                return 2
            mode = getattr(args, "agent_mode", None) or "plan"
            output_format = getattr(args, "agent_format", "text") or "text"
            if mode == "plan":
                plan = facade.build_plan(input_path, mode=mode)
                if output_format == "jsonl":
                    for event in events:
                        print(json.dumps(event, ensure_ascii=False, separators=(",", ":")))
                else:
                    console.print_json(json.dumps(plan, ensure_ascii=False))
                return 0

            # Keep the JSONL stream machine-readable for both successful runs
            # and confirmation/error exits. AgentFacade emits all lifecycle
            # events through the shared sink; flush them only after execution
            # so stdout never contains Rich markup in JSONL mode.
            result = facade.run(
                input_path,
                yes=bool(getattr(args, "non_interactive", False)),
                mode=mode,
                capture_output=(output_format == "jsonl"),
            )
            if output_format == "jsonl":
                for event in events:
                    print(json.dumps(event, ensure_ascii=False, separators=(",", ":")))
            elif result == 3:
                console.print("[yellow]Agent plan requires confirmation; re-run with --yes.[/yellow]")
            return result

        if str(getattr(args, "task", "") or "").strip().lower() == "mcp":
            args.task = "mcp"
            # MCP 命令行模式交给专用桥接层处理，保持 ainiee_cli.py 只做委托。
            return self.host.mcp_runtime_bridge.run_mcp_server_from_command(
                transport=getattr(args, "mcp_transport", "stdio"),
            )

        if str(getattr(args, "task", "") or "").strip().lower() in {"skills", "skill"}:
            invalid = _skills_task_argument_names(args)
            if invalid:
                console.print(
                    "[red]Skills server mode does not accept translation task arguments: "
                    + ", ".join(invalid)
                    + "[/red]"
                )
                return 2
            # Skills command mode is kept in the runtime bridge so TUI and CLI
            # share the same binding, authentication, and cleanup rules.
            return self.host.skills_runtime_bridge.run_skills_server_from_command(
                host=getattr(args, "skills_host", None),
                port=getattr(args, "skills_port", None),
                require_auth=(
                    False if getattr(args, "skills_no_auth", False) else None
                ),
                auth_token=getattr(args, "skills_auth_token", None),
                allow_origin=getattr(args, "skills_allow_origin", None),
                allow_remote_access=(
                    True if getattr(args, "skills_allow_remote_access", False) else None
                ),
            )

        requested_execution_mode = getattr(args, "execution_mode", None)
        try:
            normalize_cli_task_args(args)
        except TaskContractError as exc:
            console.print(f"[red]Error: {exc}[/red]")
            return 2

        if getattr(args, "glossary_impact_suggestions", False) and not getattr(args, "glossary_impact", None):
            console.print("[red]--glossary-impact-suggestions requires --glossary-impact.[/red]")
            return 2
        if getattr(args, "glossary_impact", None) and (getattr(args, "runtime_overrides", None)
                or getattr(args, "step_overrides", None) or getattr(args, "workflow_file", None)
                or getattr(args, "workflow_steps", None)):
            console.print("[red]--glossary-impact cannot be combined with workflow overrides.[/red]")
            return 2
        if getattr(args, "glossary_impact", None) and args.task != "export":
            console.print("[red]--glossary-impact requires export and a cached project.[/red]")
            return 2
        from ModuleFolders.UserInterface.BatchTaskTerminal import BatchTaskTerminal, batch_requested
        try:
            # Web 已在提交时选择单文件或批次，不能再由本机偏好重新分流。
            use_batch = batch_requested(args, None if getattr(args, "web_mode", False) else self.host.config)
        except TaskContractError as exc:
            console.print(str(exc), style="red", markup=False)
            return 2
        if use_batch:
            return BatchTaskTerminal(self.host, console=console).run(args)
        if (getattr(args, "runtime_overrides", None) or getattr(args, "step_overrides", None)
                or getattr(args, "workflow_file", None) or getattr(args, "workflow_steps", None)
                or (args.task == "queue" and getattr(args, "strict_export", False))):
            return self._run_configured_workflow(args)

        if args.profile:
            self.host.switch_active_profile(args.profile)

        if args.rules_profile:
            self.host.switch_active_rules_profile(args.rules_profile)

        if getattr(args, "strict_export", None) is not None:
            runtime = dict(getattr(self.host, "runtime_config_overrides", {}) or {})
            runtime["strict_export"] = args.strict_export
            self.host.runtime_config_overrides = runtime

        self._apply_config_overrides(args)
        self.host.save_config()

        task_map = {
            "translate": TaskType.TRANSLATION,
            "polish": TaskType.POLISH,
            "all_in_one": TaskType.TRANSLATE_AND_POLISH,
        }

        if args.task == "queue":
            return self._run_queue(args)

        if args.task in task_map:
            if not args.input_path:
                console.print("[red]Error: input_path is required for this task.[/red]")
                return 2
            if args.task == "all_in_one":
                if not args.web_mode and requested_execution_mode is None:
                    args.execution_mode = None  # Preserve the interactive profile's execution mode.
                started = self._run_all_in_one(args)
            else:
                started = self.host.run_task(
                    task_map[args.task],
                    target_path=args.input_path,
                    continue_status=args.resume,
                    non_interactive=args.non_interactive,
                    web_mode=args.web_mode,
                    execution_mode=args.execution_mode,
                    output_policy=args.output_policy,
                    output_policy_confirmed=args.output_policy_confirmed,
                    export_format=args.export_format,
                )
            return 0 if started is not False else 3

        if args.task == "export":
            if not args.input_path:
                console.print("[red]Error: input_path is required for export.[/red]")
                return 2
            result = self.host.run_export_only(
                target_path=args.input_path,
                non_interactive=args.non_interactive,
                strict_export=getattr(args, "strict_export", False),
                glossary_impact=getattr(args, "glossary_impact", None),
                glossary_impact_suggestions=getattr(args, "glossary_impact_suggestions", False),
                export_format=getattr(args, "export_format", None),
            )
            return result or 0

        return 0

    def _run_configured_workflow(self, args):
        import copy
        import json
        from ModuleFolders.Infrastructure.Automation.WorkflowRunner import WorkflowRunner
        from ModuleFolders.Infrastructure.TaskConfig.RuntimeOverrides import merge_runtime_overrides
        from ModuleFolders.Infrastructure.TaskConfig.RuntimeSnapshot import RUNTIME_SNAPSHOT_ENV

        if getattr(args, "strict_export", False):
            args.runtime_overrides = merge_runtime_overrides(args.runtime_overrides, {"strict_export": True})
        if args.task == "queue":
            from ModuleFolders.Service.TaskQueue.QueueManager import QueueManager
            manager = QueueManager()
            if args.queue_file:
                manager.load_tasks(args.queue_file)
            for task in manager.tasks:
                if task.status == "waiting":
                    task.runtime_overrides = merge_runtime_overrides(task.runtime_overrides, args.runtime_overrides)
                    task.step_overrides.update(copy.deepcopy(args.step_overrides))
            if not manager.save_tasks():
                return 2
            return self._run_queue(args)
        payload = select_task_contract_fields(vars(args))
        payload["task_type"] = args.task
        payload["web_mode"] = bool(getattr(args, "web_mode", False))
        payload.pop("queue_file", None)
        try:
            workflow_file = getattr(args, "workflow_file", None)
            if workflow_file:
                with open(workflow_file, encoding="utf-8-sig") as reader:
                    template = json.load(reader)
                if not isinstance(template, dict):
                    raise TaskContractError("Workflow file must contain an object")
                if manga_request_detected(template):
                    raise TaskContractError(MANGA_RETIRED_MESSAGE)
                saved_runtime = template.pop("runtime_overrides", {})
                template.update({key: value for key, value in payload.items() if value is not None and (key not in {"step_overrides", "runtime_overrides", "workflow_steps"} or value)})
                template["runtime_defaults"] = saved_runtime
                template.pop("workflow_file", None)
                payload = template
            if not payload.get("workflow_steps"):
                if args.task == "all_in_one":
                    payload["workflow_steps"] = [
                        {"id": "translate", "type": "translate"},
                        {"id": "polish", "type": "polish", "resume": True},
                    ]
                else:
                    payload["workflow_steps"] = [{"id": args.task, "type": args.task}]
            path = os.environ.pop(RUNTIME_SNAPSHOT_ENV, "")
            if path:
                try:
                    with open(path, encoding="utf-8") as reader:
                        payload["runtime_snapshot"] = json.load(reader)
                finally:
                    os.unlink(path)
            WorkflowRunner(self.host).run(payload)
            return 0
        except (ValueError, OSError) as exc:
            console.print(f"[red]Runtime parameters: {exc}[/red]")
            return 2

    def _apply_config_overrides(self, args):
        if args.source_lang:
            self.host.config["source_language"] = args.source_lang
        if args.target_lang:
            self.host.config["target_language"] = args.target_lang
        if args.output_path:
            self.host.config["label_output_path"] = args.output_path
            self.host.config["auto_set_output_path"] = False
        if args.project_type:
            self.host.config["translation_project"] = args.project_type

        if args.threads is not None:
            self.host.config["user_thread_counts"] = args.threads
        if args.retry is not None:
            self.host.config["retry_count"] = args.retry
        if args.timeout is not None:
            self.host.config["request_timeout"] = args.timeout
        if args.rounds is not None:
            self.host.config["round_limit"] = args.rounds
        if args.pre_lines is not None:
            self.host.config["pre_line_counts"] = args.pre_lines
        if getattr(args, "polish_mode", None):
            runtime_overrides = getattr(self.host, "runtime_config_overrides", {})
            if not isinstance(runtime_overrides, dict):
                runtime_overrides = {}
            runtime_overrides["polishing_mode_selection"] = normalize_polishing_mode(args.polish_mode)
            self.host.runtime_config_overrides = runtime_overrides

        if args.lines is not None:
            self.host.config["tokens_limit_switch"] = False
            self.host.config["lines_limit"] = max(1, min(100, int(args.lines)))
        if args.tokens is not None:
            self.host.config["tokens_limit_switch"] = True
            self.host.config["tokens_limit"] = max(400, min(16000, int(args.tokens)))

        if args.platform:
            self.host.config["target_platform"] = args.platform
        if args.model:
            self.host.config["model"] = args.model
        if args.api_url:
            self.host.config["base_url"] = args.api_url
        if args.api_key:
            if getattr(args, "_task_api_key_ephemeral", False):
                runtime_overrides = getattr(self.host, "runtime_config_overrides", {})
                if not isinstance(runtime_overrides, dict):
                    runtime_overrides = {}
                runtime_overrides["api_key"] = args.api_key
                self.host.runtime_config_overrides = runtime_overrides
            else:
                self.host.config["api_key"] = args.api_key
                target_platform = self.host.config.get("target_platform", "")
                if target_platform and target_platform in self.host.config.get("platforms", {}):
                    self.host.config["platforms"][target_platform]["api_key"] = args.api_key

        if args.think_depth is not None:
            think_depth = args.think_depth.strip() if isinstance(args.think_depth, str) else args.think_depth
            if isinstance(think_depth, str) and think_depth.isdigit():
                think_depth = int(think_depth)
            self.host.config["think_depth"] = think_depth
            target_platform = self.host.config.get("target_platform", "")
            if target_platform and target_platform in self.host.config.get("platforms", {}):
                self.host.config["platforms"][target_platform]["think_depth"] = think_depth
        if args.thinking_budget is not None:
            self.host.config["thinking_budget"] = args.thinking_budget
            target_platform = self.host.config.get("target_platform", "")
            if target_platform and target_platform in self.host.config.get("platforms", {}):
                self.host.config["platforms"][target_platform]["thinking_budget"] = args.thinking_budget
        if args.failover is not None:
            self.host.config["enable_api_failover"] = args.failover == "on"

    def _run_queue(self, args):
        import json
        import sys
        from ModuleFolders.Service.TaskQueue.QueueManager import QueueManager
        from ModuleFolders.Service.TaskQueue.QueueOutcome import QUEUE_RESULT_PREFIX, summarize_queue

        queue_manager = QueueManager()
        if args.queue_file:
            queue_manager.load_tasks(args.queue_file)

        def finish(result):
            # The API worker consumes this bounded metadata, never translated text or credentials.
            print(QUEUE_RESULT_PREFIX + json.dumps(result, ensure_ascii=False), file=sys.stdout, flush=True)
            return result["exit_code"]

        if not queue_manager.tasks:
            console.print(f"[red]Error: Task queue is empty (File: {queue_manager.queue_file}). Cannot run queue task.[/red]")
            return finish(summarize_queue([], error=getattr(queue_manager, "last_run_error", None) or "QUEUE_EMPTY"))

        console.print(f"[bold green]Running Task Queue ({len(queue_manager.tasks)} items)...[/bold green]")
        self.host._is_queue_mode = True
        self.host.start_queue_log_monitor()
        try:
            queue_manager.start_queue(self.host)
            while queue_manager.is_running:
                time.sleep(0.1)
        except KeyboardInterrupt:
            Base.cancel_active_task_session()
            Base.work_status = Base.STATUS.STOPING
            queue_manager.request_automation_stop()
            # The queue runner owns workflow children and finishes their cleanup before returning.
            queue_manager.wait_for_completion()
        finally:
            self.host.stop_queue_log_monitor()
            self.host._is_queue_mode = False

        result = getattr(queue_manager, "run_result", None)
        if result is None:
            result = summarize_queue(
                queue_manager.tasks,
                stopped=Base.work_status == Base.STATUS.STOPING,
                error=getattr(queue_manager, "last_run_error", None),
            )
        return finish(result)

    def _run_all_in_one(self, args) -> bool:
        if not self.host.prompt_selection_guard.ensure_prompts_selected(
            TaskType.TRANSLATE_AND_POLISH, interactive=False,
        ):
            return False

        common = dict(
            target_path=args.input_path,
            non_interactive=True,
            web_mode=args.web_mode,
            execution_mode=args.execution_mode,
            skip_prompt_validation=True,
        )
        if args.web_mode:
            self._select_web_phase(args, "translate")
        translate_ok = self.host.run_task(
            TaskType.TRANSLATION,
            **common,
            continue_status=args.resume,
            from_queue=True,
            output_policy=args.output_policy,
            output_policy_confirmed=args.output_policy_confirmed,
        )
        if not translate_ok or Base.work_status == Base.STATUS.STOPING:
            return False
        if args.web_mode:
            self._select_web_phase(args, "polish")
        return bool(self.host.run_task(
            TaskType.POLISH,
            **common,
            continue_status=True,
            export_format=args.export_format,
        ))

    def _select_web_phase(self, args, role):
        from ModuleFolders.Infrastructure.TaskConfig.RuntimeOverrides import apply_runtime_overrides

        overrides = {key: getattr(args, key) for key in ("platform", "model") if getattr(args, key)}
        config = apply_runtime_overrides(self.host.config, overrides, role)
        if args.api_url:
            config["base_url"] = args.api_url
        if role == "polish" and args.output_path and not config.get("polishing_output_path"):
            config["polishing_output_path"] = os.path.join(args.output_path, "polished")
        self.host.config = config
