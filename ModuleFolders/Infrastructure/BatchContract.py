"""Ordered multi-book input and explicit decisions shared by all entry points."""
from __future__ import annotations

import copy
from dataclasses import dataclass, field
from typing import Any, Mapping

from ModuleFolders.Domain.PromptBuilder.DynamicGlossary import normalize_volume
from ModuleFolders.Infrastructure.TaskConfig.RuntimeOverrides import LEGACY_ALIASES
from ModuleFolders.Infrastructure.TaskContract import QUEUE_TASK_TYPES, TaskContractError, TaskSpec


class BatchContractError(TaskContractError):
    pass


def positive_integer(value: Any, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise BatchContractError(f"{name} must be a positive integer")
    return value


def allocate_concurrency(budget: int, count: int) -> list[int]:
    """Distribute the original budget once, preserving order and a minimum of one."""
    positive_integer(budget, "concurrency budget")
    positive_integer(count, "book count")
    quotient, remainder = divmod(budget, count)
    return [max(1, quotient + (index < remainder)) for index in range(count)]


def normalize_decisions(value: Any) -> dict:
    if value is None:
        return {}
    if not isinstance(value, Mapping):
        raise BatchContractError("decisions must be an object")
    allowed = {"book_policy", "risk_policy", "incremental_policy", "confirmed", "risk_confirmed"}
    if set(value) - allowed:
        raise BatchContractError("Unknown batch decision fields")
    result = dict(value)
    for key, choices in {
        "book_policy": {"keep", "match"},
        "risk_policy": {"auto", "accept", "cancel"},
        "incremental_policy": {"use", "skip", "continue"},
    }.items():
        if key in result and result[key] not in choices:
            raise BatchContractError(f"Invalid {key}")
    for key in ("confirmed", "risk_confirmed"):
        if key in result and not isinstance(result[key], bool):
            raise BatchContractError(f"{key} must be a boolean")
    return result


def _validate_workflow(task: TaskSpec) -> None:
    expected = ["translate", "polish"] if task.task_type == "all_in_one" else [task.task_type]
    if task.workflow_steps:
        kinds = [step["type"] for step in task.workflow_steps]
        if kinds != expected and not (task.task_type == "all_in_one" and kinds == ["all_in_one"]):
            raise BatchContractError("Batch workflow must match the task's translation and polishing stages")
        supported = {"type", "id", "enabled", "profile", "rules_profile", "runtime_overrides",
                     "source_lang", "target_lang", "platform", "model", "api_url", "think_depth",
                     "thinking_budget", "lines_limit", "tokens_limit", "polish_mode"} | set(LEGACY_ALIASES)
        for step in task.workflow_steps:
            if step.get("enabled", True) is False or set(step) - supported:
                raise BatchContractError("Batch workflow contains disabled stages or unsupported per-stage fields")
        known = {step["id"] for step in task.workflow_steps}
        known |= {f"{step['id']}.{phase}" for step in task.workflow_steps if step["type"] == "all_in_one" for phase in expected}
    else:
        known = set(expected) | {f"{phase}-1" for phase in expected}
        if task.task_type == "all_in_one":
            known |= {"all_in_one", "all_in_one-1", "all_in_one-1.translate", "all_in_one-1.polish"}
    if set(task.step_overrides) - known or any(value.get("enabled", True) is False for value in task.step_overrides.values()):
        raise BatchContractError("Batch step overrides require enabled known translation or polishing stages")


@dataclass(frozen=True)
class BatchInput:
    input_path: str
    volume: int | None = None
    series: str = ""
    volume_provided: bool = False

    @classmethod
    def from_mapping(cls, value: Any, volume_map: Mapping) -> "BatchInput":
        if isinstance(value, str):
            value = {"input_path": value}
        if not isinstance(value, Mapping) or set(value) - {"input_path", "path", "volume", "series"}:
            raise BatchContractError("Each batch input requires a path and optional volume/series")
        path = value.get("input_path", value.get("path"))
        if not isinstance(path, str) or not path.strip() or "\0" in path:
            raise BatchContractError("Each batch input requires a nonempty path")
        provided = "volume" in value or path in volume_map
        raw_volume = value.get("volume", volume_map.get(path))
        volume = normalize_volume(raw_volume)
        if raw_volume not in (None, "") and (isinstance(raw_volume, bool) or not isinstance(raw_volume, (int, str)) or volume is None or volume < 1):
            raise BatchContractError("Book volume must be a positive integer")
        series = value.get("series", "")
        if not isinstance(series, str):
            raise BatchContractError("Book series must be a string")
        return cls(path, volume, series.strip(), provided)

    def to_mapping(self) -> dict:
        values = {"input_path": self.input_path, "series": self.series}
        if self.volume_provided:
            values["volume"] = self.volume
        return values


@dataclass(frozen=True)
class BatchSpec:
    task: TaskSpec
    inputs: tuple[BatchInput, ...]
    max_parallel_books: int | None = None
    decisions: dict = field(default_factory=dict)
    concurrency_budget: dict[str, int] = field(default_factory=dict)

    @classmethod
    def from_mapping(cls, data: Mapping[str, Any]) -> "BatchSpec":
        if not isinstance(data, Mapping):
            raise BatchContractError("Batch payload must be an object")
        values = copy.deepcopy(dict(data))
        raw_inputs = values.pop("inputs", values.pop("input_paths", None))
        if not isinstance(raw_inputs, (list, tuple)) or not raw_inputs:
            raise BatchContractError("inputs must be a nonempty ordered list")
        volume_map = values.pop("volume_map", {})
        if not isinstance(volume_map, Mapping):
            raise BatchContractError("volume_map must be an object")
        inputs = tuple(BatchInput.from_mapping(item, volume_map) for item in raw_inputs)
        limit = values.pop("max_parallel_books", None)
        if limit is not None:
            positive_integer(limit, "max_parallel_books")
        decisions = normalize_decisions(values.pop("decisions", None))
        budgets = values.pop("concurrency_budget", {})
        if not isinstance(budgets, Mapping) or set(budgets) - {"translate", "polish"}:
            raise BatchContractError("concurrency_budget must contain translation or polishing budgets")
        budgets = {phase: positive_integer(value, f"{phase} concurrency budget") for phase, value in budgets.items()}
        for key in ("batch_parallel_enabled", "multi_book", "preflight_version"):
            values.pop(key, None)
        values["input_path"] = inputs[0].input_path
        task = TaskSpec.from_mapping(values)
        if task.task_type not in QUEUE_TASK_TYPES or task.manga or task.execution_mode != "default_api":
            raise BatchContractError("Multi-book batches require a default API text translation or polishing task")
        if task.workflow_file:
            raise BatchContractError("Batch workflows must contain frozen workflow_steps, not a mutable workflow file")
        _validate_workflow(task)
        phases = {"translate", "polish"} if task.task_type == "all_in_one" else {task.task_type}
        if set(budgets) - phases:
            raise BatchContractError("Concurrency budgets must match the batch stages")
        return cls(task, inputs, limit, decisions, budgets)

    def to_mapping(self, *, include_api_key: bool = False) -> dict:
        values = self.task.to_mapping(include_api_key=include_api_key)
        values.pop("input_path", None)
        values.update({"inputs": [item.to_mapping() for item in self.inputs], "decisions": copy.deepcopy(self.decisions)})
        if self.max_parallel_books is not None:
            values["max_parallel_books"] = self.max_parallel_books
        if self.concurrency_budget:
            values["concurrency_budget"] = copy.deepcopy(self.concurrency_budget)
        return values

    to_dict = to_mapping
