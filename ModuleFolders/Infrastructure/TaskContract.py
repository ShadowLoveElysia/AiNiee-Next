"""跨 CLI、Web、Queue 与 Skills 的任务输入协议。"""

from __future__ import annotations

from dataclasses import dataclass, field
import copy
import json
from typing import Any, Mapping

from ModuleFolders.Infrastructure.MangaFeatureGuard import MANGA_RETIRED_MESSAGE, manga_request_detected
from ModuleFolders.Infrastructure.TaskConfig.RuntimeOverrides import (
    RuntimeOverrideError, normalize_runtime_overrides, normalize_step_overrides,
    task_runtime_overrides,
)


TASK_API_KEY_ENV = "AINIEE_WEB_TASK_API_KEY"

TRANSLATE = "translate"
POLISH = "polish"
ALL_IN_ONE = "all_in_one"
EXPORT = "export"
QUEUE = "queue"

CANONICAL_TASK_TYPES = (TRANSLATE, POLISH, ALL_IN_ONE, EXPORT, QUEUE)
QUEUE_TASK_TYPES = (TRANSLATE, POLISH, ALL_IN_ONE)
QUEUE_TASK_OVERRIDE_FIELDS = (
    "input_path",
    "execution_mode",
    "output_path",
    "profile",
    "rules_profile",
    "source_lang",
    "target_lang",
    "project_type",
    "resume",
    "platform",
    "model",
    "api_url",
    "api_key",
    "failover",
    "threads",
    "retry",
    "timeout",
    "rounds",
    "pre_lines",
    "lines_limit",
    "tokens_limit",
    "think_depth",
    "thinking_budget",
    "polish_mode",
    "runtime_overrides",
    "step_overrides",
    "workflow_steps",
    "strict_export",
    "output_policy", "output_policy_confirmed", "export_format",
)

_TASK_TYPE_ALIASES = {
    TRANSLATE: TRANSLATE,
    "translation": TRANSLATE,
    POLISH: POLISH,
    "polishing": POLISH,
    ALL_IN_ONE: ALL_IN_ONE,
    "translate_and_polish": ALL_IN_ONE,
    EXPORT: EXPORT,
    QUEUE: QUEUE,
}
_TASK_TYPE_CODES = {
    1: TRANSLATE,
    2: POLISH,
    3: ALL_IN_ONE,
    1000: TRANSLATE,
    2000: POLISH,
    4000: ALL_IN_ONE,
}
_QUEUE_CODES_BY_TASK = {
    TRANSLATE: 1000,
    POLISH: 2000,
    ALL_IN_ONE: 4000,
}
_THINK_DEPTH_NAMES = {"minimal", "low", "medium", "high", "xhigh", "max"}
_POLISH_MODES = {
    "translated_text_polish",
    "source_text_polish",
}
_POLISH_MODE_ALIASES = {
    "translated": "translated_text_polish",
    "translation": "translated_text_polish",
    "translated_text": "translated_text_polish",
    "translated-text": "translated_text_polish",
    "translated-text-polish": "translated_text_polish",
    "target": "translated_text_polish",
    "draft": "translated_text_polish",
    "source": "source_text_polish",
    "source_text": "source_text_polish",
    "source-text": "source_text_polish",
    "source-text-polish": "source_text_polish",
    "original": "source_text_polish",
}
_EXECUTION_MODES = {"default_api", "external_agent"}

TASK_CONTRACT_INPUT_FIELDS = frozenset(
    {
        "task",
        "task_type",
        "execution_mode",
        "run_all_in_one",
        "input_path",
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
        "failover",
        "threads",
        "retry",
        "timeout",
        "rounds",
        "pre_lines",
        "lines",
        "tokens",
        "lines_limit",
        "tokens_limit",
        "think_depth",
        "thinking_budget",
        "polish_mode",
        "manga",
        "runtime_overrides",
        "step_overrides",
        "strict_export", "glossary_impact", "glossary_impact_suggestions", "export_format",
        "workflow_steps", "workflow_file",
        "output_policy", "output_policy_confirmed",
        "manga_strict_models", "manga_allow_fallback", "manga_runtime_check",
        "manga_ocr_engine", "manga_detect_engine", "manga_segment_engine", "manga_inpaint_engine",
        "manga_runtime_device", "manga_detect_device", "manga_ocr_device", "manga_inpaint_device",
    }
)


class TaskContractError(ValueError):
    """任务入口数据无法归一化时抛出。"""


def normalize_task_name(value: Any) -> str:
    """把公共字符串、旧队列代码和旧短代码转换为规范任务名。"""
    if isinstance(value, bool):
        raise TaskContractError(f"Unsupported task type: {value!r}")

    if isinstance(value, int):
        try:
            return _TASK_TYPE_CODES[value]
        except KeyError as exc:
            raise TaskContractError(f"Unsupported task type: {value!r}") from exc

    text = str(value or "").strip().lower()
    if text == "manga":
        raise TaskContractError(MANGA_RETIRED_MESSAGE)
    if text.isdigit():
        try:
            return _TASK_TYPE_CODES[int(text)]
        except KeyError as exc:
            raise TaskContractError(f"Unsupported task type: {value!r}") from exc
    try:
        return _TASK_TYPE_ALIASES[text]
    except KeyError as exc:
        raise TaskContractError(f"Unsupported task type: {value!r}") from exc


def task_type_to_queue_code(value: Any) -> int:
    task_name = normalize_task_name(value)
    try:
        return _QUEUE_CODES_BY_TASK[task_name]
    except KeyError as exc:
        raise TaskContractError(f"Task type {task_name!r} cannot be queued") from exc


def select_task_contract_fields(data: Mapping[str, Any]) -> dict[str, Any]:
    """从带自动化元数据的对象中提取任务协议字段。"""
    return {key: data[key] for key in TASK_CONTRACT_INPUT_FIELDS if key in data}


def _optional_string(value: Any, field_name: str, *, preserve: bool = False) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise TaskContractError(f"{field_name} must be a string")
    if not value.strip():
        return None
    return value if preserve else value.strip()


def _bool_value(value: Any, field_name: str, *, default: bool | None = None) -> bool | None:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {"true", "on", "yes", "1"}:
            return True
        if normalized in {"false", "off", "no", "0"}:
            return False
    raise TaskContractError(f"{field_name} must be a boolean")


def _int_value(
    value: Any,
    field_name: str,
    *,
    minimum: int | None = None,
    maximum: int | None = None,
) -> int | None:
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        raise TaskContractError(f"{field_name} must be an integer")
    if isinstance(value, int):
        result = value
    elif isinstance(value, str):
        try:
            result = int(value.strip())
        except ValueError as exc:
            raise TaskContractError(f"{field_name} must be an integer") from exc
    else:
        raise TaskContractError(f"{field_name} must be an integer")

    if minimum is not None and result < minimum:
        raise TaskContractError(f"{field_name} must be >= {minimum}")
    if maximum is not None and result > maximum:
        raise TaskContractError(f"{field_name} must be <= {maximum}")
    return result


def _limit_value(value: Any, field_name: str, minimum: int, maximum: int) -> int | None:
    result = _int_value(value, field_name)
    if result is None:
        return None
    return max(minimum, min(maximum, result))


def _resolve_limit_alias(
    data: Mapping[str, Any],
    canonical_name: str,
    alias_name: str,
    minimum: int,
    maximum: int,
) -> int | None:
    canonical = _limit_value(data.get(canonical_name), canonical_name, minimum, maximum)
    alias = _limit_value(data.get(alias_name), alias_name, minimum, maximum)
    if canonical is not None and alias is not None and canonical != alias:
        raise TaskContractError(
            f"Conflicting values for {canonical_name} and legacy alias {alias_name}"
        )
    return canonical if canonical is not None else alias


def _think_depth(value: Any) -> str | int | None:
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        raise TaskContractError("think_depth must be a named level or an integer from 0 to 10000")
    if isinstance(value, int):
        if 0 <= value <= 10000:
            return value
        raise TaskContractError("think_depth must be between 0 and 10000")
    if not isinstance(value, str):
        raise TaskContractError("think_depth must be a named level or an integer from 0 to 10000")

    normalized = value.strip().lower()
    if normalized in _THINK_DEPTH_NAMES:
        return normalized
    if normalized.isdigit():
        return _think_depth(int(normalized))
    raise TaskContractError(f"Unsupported think_depth: {value!r}")


def _execution_mode(value: Any) -> str:
    """Normalize the task execution backend while preserving legacy defaults."""
    if value is None:
        return "default_api"
    if not isinstance(value, str):
        raise TaskContractError("execution_mode must be one of: default_api, external_agent")
    normalized = value.strip().lower()
    if not normalized:
        return "default_api"
    normalized = {
        "api": "default_api",
        "default": "default_api",
        "standard": "default_api",
        "agent": "external_agent",
        "external": "external_agent",
    }.get(normalized, normalized)
    if normalized not in _EXECUTION_MODES:
        raise TaskContractError(f"Unsupported execution_mode: {value!r}")
    return normalized


MANGA_ENGINE_FIELDS = ("manga_ocr_engine", "manga_detect_engine", "manga_segment_engine", "manga_inpaint_engine")
MANGA_DEVICE_FIELDS = ("manga_runtime_device", "manga_detect_device", "manga_ocr_device", "manga_inpaint_device")
MANGA_FLAG_FIELDS = ("manga_strict_models", "manga_allow_fallback", "manga_runtime_check")


def normalize_task_workflow(steps, task_type):
    if steps in (None, []):
        return []
    if isinstance(steps, str):
        try:
            steps = json.loads(steps)
        except ValueError as exc:
            raise TaskContractError("workflow_steps must contain valid JSON") from exc
    if not isinstance(steps, list):
        raise TaskContractError("workflow_steps must be an array")
    from ModuleFolders.Infrastructure.SensitiveData import contains_sensitive_data
    if contains_sensitive_data(steps):
        raise TaskContractError("Workflow steps must reference profiles instead of embedding credentials")
    if any(isinstance(step, dict) and (step.get("workflow_steps") or step.get("workflow_file")) for step in steps):
        raise TaskContractError("Nested workflows are not supported")
    from ModuleFolders.Infrastructure.Automation.WorkflowRunner import normalize_workflow_steps
    return normalize_workflow_steps(copy.deepcopy(steps), task_type)


@dataclass(frozen=True, slots=True)
class TaskSpec:
    """一次任务的不可变覆盖参数，不包含队列运行状态。"""

    task_type: str
    execution_mode: str = "default_api"
    input_path: str | None = None
    output_path: str | None = None
    profile: str | None = None
    rules_profile: str | None = None
    source_lang: str | None = None
    target_lang: str | None = None
    project_type: str | None = None
    resume: bool = False
    queue_file: str | None = None
    platform: str | None = None
    model: str | None = None
    api_url: str | None = None
    api_key: str | None = None
    failover: bool | None = None
    threads: int | None = None
    retry: int | None = None
    timeout: int | None = None
    rounds: int | None = None
    pre_lines: int | None = None
    lines_limit: int | None = None
    tokens_limit: int | None = None
    think_depth: str | int | None = None
    thinking_budget: int | None = None
    polish_mode: str | None = None
    manga: bool = False
    strict_export: bool | None = None
    export_format: str | None = None
    output_policy: str | None = None
    output_policy_confirmed: bool = False
    glossary_impact: tuple[str, str] | None = None
    glossary_impact_suggestions: bool = False
    workflow_steps: list[dict] = field(default_factory=list)
    workflow_file: str | None = None
    manga_strict_models: bool = False
    manga_allow_fallback: bool = False
    manga_runtime_check: bool = False
    manga_ocr_engine: str | None = None
    manga_detect_engine: str | None = None
    manga_segment_engine: str | None = None
    manga_inpaint_engine: str | None = None
    manga_runtime_device: str | None = None
    manga_detect_device: str | None = None
    manga_ocr_device: str | None = None
    manga_inpaint_device: str | None = None
    runtime_overrides: dict = field(default_factory=dict)
    step_overrides: dict = field(default_factory=dict)

    @classmethod
    def from_mapping(cls, data: Mapping[str, Any], *, strict: bool = True) -> "TaskSpec":
        if not isinstance(data, Mapping):
            raise TaskContractError("Task payload must be a mapping")
        if manga_request_detected(data):
            raise TaskContractError(MANGA_RETIRED_MESSAGE)
        if strict:
            unknown = sorted(set(data) - TASK_CONTRACT_INPUT_FIELDS)
            if unknown:
                raise TaskContractError(f"Unknown task fields: {', '.join(unknown)}")

        task_value = data.get("task_type")
        legacy_task_value = data.get("task")
        if task_value is None and legacy_task_value is None:
            raise TaskContractError("task or task_type is required")

        normalized_task = normalize_task_name(
            task_value if task_value is not None else legacy_task_value
        )
        if task_value is not None and legacy_task_value is not None:
            legacy_task = normalize_task_name(legacy_task_value)
            legacy_all_in_one = _bool_value(
                data.get("run_all_in_one"), "run_all_in_one", default=False
            )
            compatible_legacy_pair = (
                bool(legacy_all_in_one)
                and {normalized_task, legacy_task} == {TRANSLATE, ALL_IN_ONE}
            )
            if normalized_task != legacy_task and not compatible_legacy_pair:
                raise TaskContractError("task and task_type describe different tasks")

        run_all_in_one = _bool_value(
            data.get("run_all_in_one"), "run_all_in_one", default=False
        )
        if run_all_in_one:
            if normalized_task not in {TRANSLATE, ALL_IN_ONE}:
                raise TaskContractError(
                    "run_all_in_one is only compatible with translate or all_in_one"
                )
            normalized_task = ALL_IN_ONE

        manga_alias = any(
            isinstance(value, str) and value.strip().lower() == "manga"
            for value in (task_value, legacy_task_value)
        )
        manga = bool(_bool_value(data.get("manga"), "manga", default=False) or manga_alias)
        if manga and normalized_task != TRANSLATE:
            raise TaskContractError("manga is only supported for translate tasks")

        input_path = _optional_string(data.get("input_path"), "input_path", preserve=True)
        runtime_check = _bool_value(data.get("manga_runtime_check"), "manga_runtime_check", default=False)
        if normalized_task != QUEUE and input_path is None and not (manga and runtime_check):
            raise TaskContractError(f"input_path is required for {normalized_task} tasks")

        queue_file = _optional_string(data.get("queue_file"), "queue_file", preserve=True)
        if queue_file is not None and normalized_task != QUEUE:
            raise TaskContractError("queue_file is only supported for queue tasks")

        lines_limit = _resolve_limit_alias(data, "lines_limit", "lines", 1, 100)
        tokens_limit = _resolve_limit_alias(data, "tokens_limit", "tokens", 400, 16000)
        if lines_limit is not None and tokens_limit is not None:
            raise TaskContractError("lines_limit and tokens_limit are mutually exclusive")

        polish_mode = _optional_string(data.get("polish_mode"), "polish_mode")
        if polish_mode is not None:
            polish_mode = polish_mode.lower().replace(" ", "_")
            polish_mode = _POLISH_MODE_ALIASES.get(polish_mode, polish_mode)
            if polish_mode not in _POLISH_MODES:
                raise TaskContractError(f"Unsupported polish_mode: {polish_mode!r}")
            if normalized_task not in {POLISH, ALL_IN_ONE}:
                raise TaskContractError("polish_mode is only supported for polish tasks")

        strict_export = _bool_value(data.get("strict_export"), "strict_export")
        export_format = _optional_string(data.get("export_format"), "export_format")
        if export_format is not None:
            export_format = export_format.lower()
            if normalized_task == QUEUE or manga or export_format not in {"epub", "mobi", "azw3", "fb2", "pdf", "txt", "docx", "htmlz", "kepub"}:
                raise TaskContractError("export_format requires a text task and a supported ebook format")
        output_policy = _optional_string(data.get("output_policy"), "output_policy")
        output_confirmed = bool(_bool_value(data.get("output_policy_confirmed"), "output_policy_confirmed", default=False))
        if output_policy is not None:
            if output_policy not in {"resume", "archive", "overwrite", "cancel"} or normalized_task not in QUEUE_TASK_TYPES or manga:
                raise TaskContractError("output_policy requires a text task and resume/archive/overwrite/cancel")
            if output_policy in {"archive", "overwrite"} and not output_confirmed:
                raise TaskContractError("Archiving or overwriting existing output requires output_policy_confirmed=true")
            if output_policy != "resume" and _bool_value(data.get("resume"), "resume", default=False):
                raise TaskContractError("resume conflicts with output_policy")
        glossary_impact = data.get("glossary_impact")
        if glossary_impact is not None:
            if not isinstance(glossary_impact, (list, tuple)) or len(glossary_impact) != 2:
                raise TaskContractError("glossary_impact requires old and new rules paths")
            glossary_impact = tuple(_optional_string(value, "glossary_impact", preserve=True) for value in glossary_impact)
            if not all(glossary_impact) or normalized_task != EXPORT:
                raise TaskContractError("glossary_impact requires export and two nonempty rules paths")
        suggestions = bool(_bool_value(data.get("glossary_impact_suggestions"), "glossary_impact_suggestions", default=False))
        if suggestions and glossary_impact is None:
            raise TaskContractError("glossary_impact_suggestions requires glossary_impact")
        if glossary_impact and export_format:
            raise TaskContractError("glossary_impact analysis does not export a converted document")
        workflow_steps = normalize_task_workflow(data.get("workflow_steps"), normalized_task)
        workflow_file = _optional_string(data.get("workflow_file"), "workflow_file", preserve=True)
        if workflow_steps and workflow_file:
            raise TaskContractError("workflow_steps and workflow_file are mutually exclusive")
        if (workflow_steps or workflow_file) and (manga or normalized_task not in QUEUE_TASK_TYPES):
            raise TaskContractError("Custom workflows require a text translation or polishing task")
        manga_options = {key: _optional_string(data.get(key), key) for key in (*MANGA_ENGINE_FIELDS, *MANGA_DEVICE_FIELDS)}
        manga_options.update({key: bool(_bool_value(data.get(key), key, default=False)) for key in MANGA_FLAG_FIELDS})
        if any(value not in (None, False) for value in manga_options.values()) and not manga:
            raise TaskContractError("Manga execution options require manga=true")
        if any(value not in (None, "auto", "cpu", "cuda", "mps") for key, value in manga_options.items() if key in MANGA_DEVICE_FIELDS):
            raise TaskContractError("Unsupported manga compute device")
        execution_mode = _execution_mode(data.get("execution_mode"))
        if execution_mode == "external_agent" and (manga or normalized_task in {EXPORT, QUEUE}):
            raise TaskContractError("External-Agent mode only supports individual text translation and polishing tasks")
        if strict_export is not None and manga:
            raise TaskContractError("strict_export is a text export option; manga uses its quality gate")

        try:
            runtime_overrides = normalize_runtime_overrides(data.get("runtime_overrides"))
            if strict_export is not None and normalized_task != EXPORT and not manga:
                if "strict_export" in runtime_overrides and runtime_overrides["strict_export"] != strict_export:
                    raise RuntimeOverrideError("Conflicting strict_export values")
                runtime_overrides["strict_export"] = strict_export
            if glossary_impact and (runtime_overrides or data.get("step_overrides") or workflow_steps or workflow_file):
                raise RuntimeOverrideError("glossary_impact cannot be combined with workflow overrides")
            step_overrides = normalize_step_overrides(data.get("step_overrides"))
            task_runtime_overrides({**data, "runtime_overrides": runtime_overrides})
            if (runtime_overrides or step_overrides) and (manga or normalized_task == EXPORT):
                raise RuntimeOverrideError("Runtime overrides apply to text translation workflows")
        except RuntimeOverrideError as exc:
            raise TaskContractError(str(exc)) from exc

        return cls(
            task_type=normalized_task,
            execution_mode=_execution_mode(data.get("execution_mode")),
            input_path=input_path,
            output_path=_optional_string(data.get("output_path"), "output_path", preserve=True),
            profile=_optional_string(data.get("profile"), "profile"),
            rules_profile=_optional_string(data.get("rules_profile"), "rules_profile"),
            source_lang=_optional_string(data.get("source_lang"), "source_lang"),
            target_lang=_optional_string(data.get("target_lang"), "target_lang"),
            project_type=_optional_string(data.get("project_type"), "project_type"),
            resume=bool(_bool_value(data.get("resume"), "resume", default=False)),
            queue_file=queue_file,
            platform=_optional_string(data.get("platform"), "platform"),
            model=_optional_string(data.get("model"), "model"),
            api_url=_optional_string(data.get("api_url"), "api_url"),
            api_key=_optional_string(data.get("api_key"), "api_key", preserve=True),
            failover=_bool_value(data.get("failover"), "failover"),
            threads=_int_value(data.get("threads"), "threads", minimum=0),
            retry=_int_value(data.get("retry"), "retry", minimum=0),
            timeout=_int_value(data.get("timeout"), "timeout", minimum=1),
            rounds=_int_value(data.get("rounds"), "rounds", minimum=1),
            pre_lines=_int_value(data.get("pre_lines"), "pre_lines", minimum=0),
            lines_limit=lines_limit,
            tokens_limit=tokens_limit,
            think_depth=_think_depth(data.get("think_depth")),
            thinking_budget=_int_value(
                data.get("thinking_budget"), "thinking_budget", minimum=-1
            ),
            polish_mode=polish_mode,
            manga=manga,
            strict_export=strict_export,
            export_format=export_format,
            output_policy=output_policy,
            output_policy_confirmed=output_confirmed,
            glossary_impact=glossary_impact,
            glossary_impact_suggestions=suggestions,
            workflow_steps=workflow_steps,
            workflow_file=workflow_file,
            **manga_options,
            runtime_overrides=runtime_overrides,
            step_overrides=step_overrides,
        )

    def to_mapping(
        self,
        *,
        include_none: bool = False,
        include_api_key: bool = False,
    ) -> dict[str, Any]:
        result = {
            "task_type": self.task_type,
            "execution_mode": self.execution_mode,
            "input_path": self.input_path,
            "output_path": self.output_path,
            "profile": self.profile,
            "rules_profile": self.rules_profile,
            "source_lang": self.source_lang,
            "target_lang": self.target_lang,
            "project_type": self.project_type,
            "resume": self.resume,
            "queue_file": self.queue_file,
            "platform": self.platform,
            "model": self.model,
            "api_url": self.api_url,
            "failover": self.failover,
            "threads": self.threads,
            "retry": self.retry,
            "timeout": self.timeout,
            "rounds": self.rounds,
            "pre_lines": self.pre_lines,
            "lines_limit": self.lines_limit,
            "tokens_limit": self.tokens_limit,
            "think_depth": self.think_depth,
            "thinking_budget": self.thinking_budget,
            "polish_mode": self.polish_mode,
            "manga": self.manga,
            "strict_export": self.strict_export,
            "export_format": self.export_format,
            "output_policy": self.output_policy,
            "output_policy_confirmed": self.output_policy_confirmed,
            "glossary_impact": list(self.glossary_impact) if self.glossary_impact else None,
            "glossary_impact_suggestions": self.glossary_impact_suggestions,
            "workflow_steps": copy.deepcopy(self.workflow_steps),
            "workflow_file": self.workflow_file,
            **{name: getattr(self, name) for name in (*MANGA_ENGINE_FIELDS, *MANGA_DEVICE_FIELDS, *MANGA_FLAG_FIELDS)},
            "runtime_overrides": copy.deepcopy(self.runtime_overrides),
            "step_overrides": copy.deepcopy(self.step_overrides),
        }
        if include_api_key:
            result["api_key"] = self.api_key
        if include_none:
            return result
        return {key: value for key, value in result.items() if value is not None}

    def to_queue_task_type(self) -> int:
        return task_type_to_queue_code(self.task_type)

    def to_queue_fields(self, *, include_api_key: bool = True) -> dict[str, Any]:
        """生成当前 QueueTaskItem 构造器使用的兼容字段。"""
        if manga_request_detected(self.to_mapping()):
            raise TaskContractError(MANGA_RETIRED_MESSAGE)
        if self.workflow_file:
            raise TaskContractError("Queue items require inline workflow_steps, not a mutable workflow file")
        if self.queue_file is not None:
            raise TaskContractError("queue_file cannot be stored inside a queue item")

        mapping = self.to_mapping(include_none=True, include_api_key=include_api_key)
        result = {
            field: mapping[field]
            for field in QUEUE_TASK_OVERRIDE_FIELDS
            if include_api_key or field != "api_key"
        }
        result["task_type"] = self.to_queue_task_type()
        return result


def build_cli_args(
    task: TaskSpec | Mapping[str, Any],
    *,
    non_interactive: bool = False,
    web_mode: bool = False,
) -> list[str]:
    """生成不含可见凭据的 CLI argv 片段。"""
    spec = task if isinstance(task, TaskSpec) else TaskSpec.from_mapping(task)
    if manga_request_detected(spec.to_mapping()):
        raise TaskContractError(MANGA_RETIRED_MESSAGE)
    args = [spec.task_type]
    if spec.input_path is not None:
        args.append(spec.input_path)

    value_options = (
        ("--output", spec.output_path),
        ("--profile", spec.profile),
        ("--rules-profile", spec.rules_profile),
        ("--queue-file", spec.queue_file),
        ("--source", spec.source_lang),
        ("--target", spec.target_lang),
        ("--type", spec.project_type),
        ("--threads", spec.threads),
        ("--retry", spec.retry),
        ("--rounds", spec.rounds),
        ("--timeout", spec.timeout),
        ("--polish-mode", spec.polish_mode),
        ("--platform", spec.platform),
        ("--model", spec.model),
        ("--api-url", spec.api_url),
        ("--think-depth", spec.think_depth),
        ("--thinking-budget", spec.thinking_budget),
        ("--lines", spec.lines_limit),
        ("--tokens", spec.tokens_limit),
        ("--pre-lines", spec.pre_lines),
        ("--workflow-file", spec.workflow_file),
        ("--export-format", spec.export_format),
        ("--output-policy", spec.output_policy),
        *(("--" + name.replace("_", "-"), getattr(spec, name)) for name in (*MANGA_ENGINE_FIELDS, *MANGA_DEVICE_FIELDS)),
    )
    for option, value in value_options:
        if value is not None:
            args.extend([option, str(value)])

    if spec.execution_mode != "default_api":
        args.extend(["--execution-mode", spec.execution_mode])

    for option, value in (("--runtime-overrides", spec.runtime_overrides), ("--step-overrides", spec.step_overrides)):
        if value:
            args.extend([option, json.dumps(value, ensure_ascii=False, separators=(",", ":"))])

    if spec.workflow_steps:
        args.extend(["--workflow-steps", json.dumps(spec.workflow_steps, ensure_ascii=False, separators=(",", ":"))])
    if spec.strict_export is not None:
        args.append("--strict-export" if spec.strict_export else "--no-strict-export")
    if spec.glossary_impact:
        args.extend(["--glossary-impact", *spec.glossary_impact])
    if spec.glossary_impact_suggestions:
        args.append("--glossary-impact-suggestions")
    if spec.output_policy_confirmed:
        args.append("--output-policy-confirmed")
    for name in MANGA_FLAG_FIELDS:
        if getattr(spec, name):
            args.append("--" + name.replace("_", "-"))
    if spec.resume:
        args.append("--resume")
    if spec.failover is not None:
        args.extend(["--failover", "on" if spec.failover else "off"])
    if spec.manga:
        args.append("--manga")
    if non_interactive:
        args.append("--yes")
    if web_mode:
        args.append("--web-mode")
    return args
