"""Terminal adapters for the shared multi-book preflight and task runtime."""

from __future__ import annotations

import argparse
import copy
import json
import logging
from pathlib import Path
import signal
import sys
import time
from typing import Any

from rich.console import Console, Group
from rich.live import Live
from rich.panel import Panel
from rich.prompt import Confirm, IntPrompt, Prompt
from rich.table import Table

from ModuleFolders.Infrastructure.TaskConfig.ConfigRegistry import get_default_value
from ModuleFolders.Infrastructure.MangaFeatureGuard import MANGA_RETIRED_MESSAGE, manga_request_detected
from ModuleFolders.Infrastructure.TaskContract import (
    TaskContractError, normalize_task_name, select_task_contract_fields,
)


def _positive_int(value: str) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError) as exc:
        raise argparse.ArgumentTypeError("must be a positive integer") from exc
    if number < 1:
        raise argparse.ArgumentTypeError("must be a positive integer")
    return number


def add_batch_cli_arguments(parser: argparse.ArgumentParser) -> None:
    group = parser.add_argument_group("Multi-book batch")
    group.add_argument("--multi-book", action=argparse.BooleanOptionalAction, default=None,
                       help="Process an ordered input batch in isolated book processes.")
    group.add_argument("--max-parallel-books", type=_positive_int,
                       help="Book process limit for this run; does not change saved settings.")
    group.add_argument("--batch-input", action="append", default=[], metavar="PATH",
                       help="Add an input to the batch; repeat in the required order.")
    group.add_argument("--batch-manifest", metavar="JSON_FILE",
                       help="JSON input array or batch object; relative paths use the manifest folder.")
    group.add_argument("--batch-resume", metavar="TASK_ID_OR_JSON",
                       help="Recover a confirmed batch ID or approved manifest, preserving book caches and completed books.")
    group.add_argument("--batch-volumes", metavar="JSON_OR_FILE",
                       help="JSON path-to-volume map, inline or in a file.")
    group.add_argument("--batch-book-policy", choices=["keep", "match"],
                       help="Keep the book limit or match this batch's input count.")
    group.add_argument("--batch-risk-policy", choices=["auto", "accept", "cancel"],
                       help="Explicit high-concurrency decision; --yes never supplies this choice.")
    group.add_argument("--batch-risk-confirmed", action="store_true",
                       help="Accept an automatic allocation that still exceeds the warning threshold.")
    group.add_argument("--batch-incremental-policy", choices=["use", "skip", "continue"],
                       help="Use incremental glossary rules, skip them for this run, or continue without them.")
    group.add_argument("--batch-confirm", action="store_true",
                       help="Submit the completed preflight; risk and glossary decisions remain explicit.")
    group.add_argument("--batch-preflight-only", action="store_true",
                       help="Print the shared report without starting any book.")
    group.add_argument("--batch-enqueue", action="store_true",
                       help="Confirm this batch as one queue entry without starting it.")


def batch_requested(args: Any, config: dict | None = None) -> bool:
    explicit = getattr(args, "multi_book", None)
    selectors = any(getattr(args, name, None) for name in (
        "batch_input", "batch_manifest", "batch_resume", "batch_volumes", "max_parallel_books",
        "batch_book_policy", "batch_risk_policy", "batch_risk_confirmed", "batch_incremental_policy",
        "batch_confirm", "batch_preflight_only", "batch_enqueue",
    ))
    if explicit is False and selectors:
        raise TaskContractError("--no-multi-book cannot be combined with batch options")
    if explicit is not None:
        return explicit
    return selectors or bool(
        (config or {}).get("batch_parallel_enabled", False)
        and getattr(args, "task", None) in {"translate", "polish", "all_in_one"}
    )


def validate_batch_cli_task(args: Any) -> None:
    if getattr(args, "multi_book", None) is None and not batch_requested(args):
        return
    if getattr(args, "task", None) not in {"translate", "polish", "all_in_one"} or getattr(args, "manga", False):
        raise TaskContractError("Batch options require a translate, polish, or all_in_one text task")


def _load_json(value: str, *, file_only: bool = False) -> tuple[Any, Path | None]:
    path = Path(value).expanduser()
    try:
        is_file = path.is_file()
    except OSError:
        is_file = False
    if is_file:
        with path.open(encoding="utf-8-sig") as reader:
            return json.load(reader), path.resolve().parent
    if file_only:
        raise TaskContractError("Batch manifest does not exist")
    try:
        return json.loads(value), None
    except ValueError as exc:
        raise TaskContractError("Batch volumes must be a JSON object or JSON file") from exc


def _input_path(value: str, base: Path | None = None) -> str:
    from ModuleFolders.UserInterface.CommandModeRunner import normalize_cli_path

    if not isinstance(value, str) or not value.strip():
        raise TaskContractError("Every batch input requires a nonempty path")
    candidate = Path(value.strip().strip('"').strip("'")).expanduser()
    if base is not None and not candidate.is_absolute() and not (len(value) > 1 and value[1] == ":"):
        candidate = base / candidate
    return normalize_cli_path(str(candidate))


def _cli_batch_decisions(args: Any, initial: dict | None = None) -> dict:
    if initial is not None and not isinstance(initial, dict):
        raise TaskContractError("Batch decisions must be an object")
    decisions = copy.deepcopy(initial or {})
    for name in ("book_policy", "risk_policy", "incremental_policy"):
        value = getattr(args, f"batch_{name}", None)
        if value is not None:
            decisions[name] = value
    if getattr(args, "batch_risk_confirmed", False):
        decisions["risk_confirmed"] = True
    if getattr(args, "batch_confirm", False) or getattr(args, "non_interactive", False):
        decisions["confirmed"] = True
    return decisions


def build_cli_batch_payload(args: Any) -> dict:
    """Merge a manifest and CLI overrides without touching profiles or persistent config."""
    manifest: dict = {}
    base = None
    if getattr(args, "batch_manifest", None):
        loaded, base = _load_json(args.batch_manifest, file_only=True)
        if isinstance(loaded, list):
            manifest = {"inputs": loaded}
        elif isinstance(loaded, dict):
            manifest = copy.deepcopy(loaded)
        else:
            raise TaskContractError("Batch manifest must be an input array or batch object")
    if manga_request_detected(manifest) or manga_request_detected(vars(args)):
        raise TaskContractError(MANGA_RETIRED_MESSAGE)
    raw_inputs = manifest.pop("inputs", [])
    if not isinstance(raw_inputs, list):
        raise TaskContractError("Batch manifest inputs must be an array")
    inputs = []
    for entry in raw_inputs:
        if isinstance(entry, str):
            inputs.append(_input_path(entry, base))
        elif isinstance(entry, dict) and "input_path" in entry:
            inputs.append({**entry, "input_path": _input_path(entry["input_path"], base)})
        else:
            raise TaskContractError("Batch input entries must be paths or objects with input_path")
    positional = getattr(args, "input_path", None)
    if positional:
        inputs.insert(0, _input_path(positional))
    inputs.extend(_input_path(path) for path in getattr(args, "batch_input", []) or [])
    if not inputs:
        raise TaskContractError("Batch inputs are required; use --batch-input or --batch-manifest")

    fields = select_task_contract_fields(vars(args))
    fields.pop("input_path", None)
    fields.pop("task", None)
    fields.pop("queue_file", None)
    # False parser defaults must not erase explicit manifest task options.
    for key, value in fields.items():
        if value not in (None, [], {}) and (value is not False or key not in manifest):
            manifest[key] = value
    manifest["task_type"] = normalize_task_name(args.task)
    manifest.pop("task", None)
    manifest["inputs"] = inputs
    if getattr(args, "max_parallel_books", None) is not None:
        manifest["max_parallel_books"] = args.max_parallel_books
    volume_map = manifest.get("volume_map", {})
    if not isinstance(volume_map, dict):
        raise TaskContractError("volume_map must be an object")
    volume_map = {_input_path(path, base): volume for path, volume in volume_map.items()}
    if getattr(args, "batch_volumes", None):
        supplied, volume_base = _load_json(args.batch_volumes)
        if not isinstance(supplied, dict):
            raise TaskContractError("--batch-volumes requires a path-to-volume JSON object")
        volume_map.update({_input_path(path, volume_base): volume for path, volume in supplied.items()})
    manifest["volume_map"] = volume_map
    for entry in inputs:
        if isinstance(entry, dict) and entry["input_path"] in volume_map:
            entry["volume"] = volume_map[entry["input_path"]]
    manifest["decisions"] = _cli_batch_decisions(args, manifest.get("decisions"))
    if manifest.get("resume"):
        raise TaskContractError("A batch resume requires --batch-resume TASK_ID_OR_JSON; a new preflight cannot locate previous caches")
    return manifest


def show_queue_batch_snapshot(host: Any, snapshot: dict) -> None:
    """Render queue batch progress without allowing presentation errors to stop work."""
    try:
        display = getattr(host, "_batch_terminal_display", None)
        if display is None:
            display = BatchTaskTerminal(host)
            host._batch_terminal_display = display
        display.show_queue_snapshot(snapshot)
    except Exception:
        logging.getLogger(__name__).warning("Batch terminal dashboard could not be updated.")


class BatchTaskTerminal:
    def __init__(self, host: Any, *, console: Console | None = None):
        self.host = host
        self.console = console or Console()
        self._queue_live: Live | None = None

    def _text(self, key: str, fallback: str) -> str:
        i18n = getattr(self.host, "i18n", None)
        value = i18n.get(key) if i18n is not None else None
        return fallback if value in (None, "", key) else value

    def run(self, args: Any) -> int:
        try:
            validate_batch_cli_task(args)
            if getattr(args, "batch_resume", None):
                return self.run_resume(args)
            payload = build_cli_batch_payload(args)
            return self.run_payload(
                payload,
                interactive=not bool(getattr(args, "non_interactive", False)) and sys.stdin.isatty(),
                preflight_only=bool(getattr(args, "batch_preflight_only", False)),
                enqueue=bool(getattr(args, "batch_enqueue", False)),
                queue_file=getattr(args, "queue_file", None),
            )
        except (ValueError, OSError, TypeError) as exc:
            self.console.print(str(exc), style="red", markup=False)
            return 2

    def run_resume(self, args: Any) -> int:
        from ModuleFolders.Service.BatchTask.preflight import BatchPreflightService

        fields = select_task_contract_fields(vars(args))
        ignored = {"task", "task_type", "api_key", "resume", "execution_mode", "queue_file"}
        changed = [key for key, value in fields.items()
                   if key not in ignored and value not in (None, False, "", [], {})]
        changed.extend(name for name in ("batch_input", "batch_manifest", "batch_volumes", "max_parallel_books")
                       if getattr(args, name, None))
        if changed:
            raise TaskContractError("Recovery uses the confirmed batch snapshot; remove task overrides: " + ", ".join(changed))
        if getattr(args, "execution_mode", None) not in (None, "default_api"):
            raise TaskContractError("Confirmed batch recovery requires the default API execution mode")
        record = self._resume_record(args.batch_resume)
        service = BatchPreflightService(project_root=self.host.PROJECT_ROOT)
        payload = service.resume_request(record)
        if payload.get("task_type") != normalize_task_name(args.task):
            raise TaskContractError("The requested task type does not match the confirmed recovery batch")
        payload["decisions"] = _cli_batch_decisions(args, payload.get("decisions"))
        if getattr(args, "api_key", None):
            payload["api_key"] = args.api_key
        return self.run_payload(
            payload,
            interactive=not bool(getattr(args, "non_interactive", False)) and sys.stdin.isatty(),
            preflight_only=bool(getattr(args, "batch_preflight_only", False)),
            enqueue=bool(getattr(args, "batch_enqueue", False)),
            queue_file=getattr(args, "queue_file", None),
        )

    @staticmethod
    def _resume_record(reference: str) -> dict:
        try:
            is_file = Path(reference).expanduser().is_file()
        except OSError:
            is_file = False
        if is_file:
            record, _ = _load_json(reference, file_only=True)
            if not isinstance(record, dict):
                raise TaskContractError("A recovery manifest must contain an approved batch object")
        else:
            from ModuleFolders.Service.TaskRuntime.manager import TaskManager
            from ModuleFolders.Service.TaskRuntime.task_records import list_records

            record = next((item for item in list_records(TaskManager())
                           if item.get("is_batch") and reference in {item.get("task_id"), item.get("batch_id")}), None)
            if record is None:
                raise TaskContractError("Batch execution record not found; provide its task ID or approved manifest")
        status = record.get("status")
        if status is not None and status not in {
            "stopped", "cancelled", "interrupted", "failed", "error", "partial", "partial_failed", "partial_failure",
        }:
            raise TaskContractError("Only stopped or incomplete batches can be resumed")
        return record

    def resume_interactive(self, task_type: Any) -> int:
        reference = Prompt.ask(self._text("batch_cli_resume_reference", "Confirmed batch/task ID or approved recovery manifest"), default="").strip()
        if not reference:
            return 3
        return self.run(argparse.Namespace(task=normalize_task_name(task_type), batch_resume=reference, non_interactive=False))

    def run_interactive(self, task_type: Any, *, enqueue: bool = False) -> int:
        task_name = normalize_task_name(task_type)
        inputs: list[str] = []
        while True:
            self.console.print(self._text("batch_cli_input_hint", "Select a book, then add more books or review the batch."))
            start = self.host.config.get("label_input_path", ".") or "."
            if Path(start).is_file():
                start = str(Path(start).parent)
            selected = self.host.file_selector.select_path(start_path=start, select_file=True, select_dir=True)
            if selected and selected not in inputs:
                inputs.append(selected)
            if not selected and not inputs:
                return 3
            if not Confirm.ask(self._text("batch_cli_add_another", "Add another book?"), default=False):
                break
        limit = IntPrompt.ask(
            self._text("batch_cli_book_limit", "Simultaneous books for this run"),
            default=max(1, int(self.host.config.get("max_parallel_books", get_default_value("max_parallel_books")))),
        )
        if limit < 1:
            self.console.print("Book limit must be a positive integer", style="red")
            return 2
        payload = {
            "task_type": task_name, "inputs": inputs, "max_parallel_books": limit,
            "profile": getattr(self.host, "active_profile_name", None),
            "rules_profile": getattr(self.host, "active_rules_profile_name", None),
        }
        if task_name == "polish":
            payload["polish_mode"] = self.host._select_polishing_mode(persist=False)
        try:
            return self.run_payload(payload, interactive=True, enqueue=enqueue)
        except (ValueError, OSError, TypeError) as exc:
            self.console.print(str(exc), style="red", markup=False)
            return 2

    def run_payload(self, payload: dict, *, interactive: bool, preflight_only: bool = False,
                    enqueue: bool = False, queue_file: str | None = None) -> int:
        payload = copy.deepcopy(payload)
        api_key = payload.pop("api_key", None)
        if api_key is not None and not isinstance(api_key, str):
            raise TaskContractError("api_key must be a string")
        if enqueue and api_key:
            raise TaskContractError("Queued batches require profile credentials instead of an ephemeral API key")
        approved, result = self._prepare_payload(payload, interactive=interactive, preflight_only=preflight_only, enqueue=enqueue)
        if approved is None:
            return result
        if enqueue:
            return self._enqueue(approved, queue_file)
        return self._execute(approved, interactive=interactive, api_key=api_key) if api_key else self._execute(approved, interactive=interactive)

    def review_payload(self, payload: dict, *, enqueue: bool = True) -> dict | None:
        """Confirm an edited queue draft without adding or starting a task."""
        if payload.get("api_key"):
            raise TaskContractError("Queued batches require profile credentials instead of an ephemeral API key")
        approved, _ = self._prepare_payload(copy.deepcopy(payload), interactive=True, enqueue=enqueue)
        return approved

    def _prepare_payload(self, payload: dict, *, interactive: bool, preflight_only: bool = False,
                         enqueue: bool = False) -> tuple[dict | None, int]:
        from ModuleFolders.Service.BatchTask.preflight import BatchPreflightService

        service = BatchPreflightService(project_root=self.host.PROJECT_ROOT)
        report = service.preview(payload)
        if preflight_only or not interactive:
            self.console.print_json(json.dumps(report, ensure_ascii=False))
        if preflight_only:
            return None, 0 if all(book.get("valid", True) for book in report.get("books", [])) else 2
        if not report.get("books") or (not interactive and any(not book.get("valid", True) for book in report["books"])):
            return None, 2
        if interactive:
            report = self._review(service, payload, report, enqueue=enqueue)
            if report is None:
                return None, 3
        decisions = payload.get("decisions", {})
        if not interactive and (report.get("required_decisions") or not decisions.get("confirmed")):
            self.console.print(self._text("batch_cli_pending", "Batch is awaiting explicit decisions; no task was started."), style="yellow")
            return None, 3
        try:
            approved = service.confirm(payload, report["preflight_version"], decisions)
        except ValueError as exc:
            self.console.print(str(exc), style="yellow", markup=False)
            return None, 3
        return approved, 0

    def _review(self, service: Any, payload: dict, report: dict, *, enqueue: bool = False) -> dict | None:
        decisions = payload.setdefault("decisions", {})
        decisions.pop("confirmed", None)
        while True:
            self.console.print(self._report_view(report))
            if report.get("cancelled"):
                return None
            required = set(report.get("required_decisions", []))
            if "book_policy" in required:
                choice = Prompt.ask(
                    self._text("batch_cli_limit_choice", "More books than the limit: match this batch / keep the limit / cancel"),
                    choices=["match", "keep", "cancel"], default="keep",
                )
                if choice == "cancel":
                    return None
                decisions["book_policy"] = choice
                report = service.preview(payload)
                continue
            if "incremental_policy" in required:
                choice = Prompt.ask(
                    self._text("batch_cli_glossary_choice", "Incremental glossary: configure / continue without / cancel"),
                    choices=["configure", "continue", "cancel"], default="configure",
                )
                if choice == "cancel":
                    return None
                if choice == "configure":
                    self.host.glossary_menu.prompt_menu()
                else:
                    decisions["incremental_policy"] = "continue"
                report = service.preview(payload)
                continue
            if "volumes" in required:
                if not self._edit_volumes(payload, report, require_missing=True):
                    return None
                report = service.preview(payload)
                continue
            if "risk_policy" in required or "risk_confirmed" in required:
                choice = Prompt.ask(
                    self._text("batch_cli_risk_choice", "High API concurrency: cancel / automatically allocate / accept current values"),
                    choices=["cancel", "auto", "accept"], default="cancel",
                )
                if choice == "cancel":
                    return None
                if report.get("allocation_mode") == "auto" and choice == "accept":
                    decisions["risk_confirmed"] = True
                else:
                    decisions["risk_policy"] = choice
                    decisions.pop("risk_confirmed", None)
                report = service.preview(payload)
                continue
            submit = "queue" if enqueue else "start"
            label = self._text("batch_cli_final_queue_choice", "Confirm add to queue / edit volumes / glossary / book limit / cancel") if enqueue else self._text("batch_cli_final_choice", "Confirm start / edit volumes / glossary / book limit / cancel")
            label += " / " + self._text("batch_cli_edit_files", "edit files") + " files"
            choice = Prompt.ask(label, choices=[submit, "files", "volumes", "glossary", "limit", "cancel"], default="cancel")
            if choice == "cancel":
                return None
            if choice == "files":
                self._edit_inputs(payload, report)
            elif choice == "volumes":
                self._edit_volumes(payload, report)
            elif choice == "glossary":
                policy = Prompt.ask(
                    self._text("batch_cli_glossary_policy", "Glossary rules for this run: use / skip incremental / configure"),
                    choices=["use", "skip", "configure"], default="use",
                )
                if policy == "configure":
                    self.host.glossary_menu.prompt_menu()
                else:
                    decisions["incremental_policy"] = policy
            elif choice == "limit":
                limit = IntPrompt.ask(self._text("batch_cli_book_limit", "Simultaneous books for this run"),
                                      default=report["configured_book_limit"])
                if limit > 0:
                    payload["max_parallel_books"] = limit
                    decisions.pop("book_policy", None)
                    decisions.pop("risk_policy", None)
                    decisions.pop("risk_confirmed", None)
            else:
                decisions["confirmed"] = True
                return service.preview(payload)
            report = service.preview(payload)

    def _edit_inputs(self, payload: dict, report: dict) -> None:
        choice = Prompt.ask(self._text("batch_cli_files_action", "Files: add / remove / return"),
                            choices=["add", "remove", "return"], default="return")
        if choice == "return":
            return
        books = report.get("books", [])
        inputs = [{key: book.get(key) for key in ("input_path", "volume", "series")} for book in books]
        if choice == "add":
            selected = self.host.file_selector.select_path(start_path=self.host.PROJECT_ROOT, select_file=True, select_dir=True)
            if not selected:
                return
            inputs.append({"input_path": selected})
        else:
            index = IntPrompt.ask(self._text("batch_cli_remove_book", "Book number to remove (0 = return)"), default=0)
            if not 1 <= index <= len(inputs) or len(inputs) == 1:
                return
            inputs.pop(index - 1)
        payload["inputs"] = inputs
        for key in ("book_policy", "risk_policy", "risk_confirmed", "confirmed"):
            payload["decisions"].pop(key, None)

    def _edit_volumes(self, payload: dict, report: dict, *, require_missing: bool = False) -> bool:
        books = report.get("books", [])
        if require_missing:
            for book in books:
                if book.get("volume") is None:
                    value = Prompt.ask(f"{book['name']} — {self._text('batch_cli_volume_hint', 'Volume: positive integer, or cancel')}", default="cancel")
                    if value == "cancel":
                        return False
                    try:
                        self._set_volume(payload, book["input_path"], _positive_int(value))
                    except argparse.ArgumentTypeError:
                        self.console.print(self._text("batch_cli_volume_invalid", "Volume must be a positive integer"), style="red")
                        return True
            return True
        choice = IntPrompt.ask(self._text("batch_cli_edit_volume", "Book number to edit (0 = return)"), default=0)
        if 1 <= choice <= len(books):
            book = books[choice - 1]
            volume = IntPrompt.ask(self._text("batch_cli_volume", "Volume"), default=book.get("volume") or 1)
            if volume > 0:
                self._set_volume(payload, book["input_path"], volume)
        return True

    @staticmethod
    def _set_volume(payload: dict, path: str, volume: int) -> None:
        payload.setdefault("volume_map", {})[path] = volume
        for entry in payload.get("inputs", []):
            if isinstance(entry, dict) and entry.get("input_path") == path:
                entry["volume"] = volume

    def _report_view(self, report: dict) -> Group:
        summary = Table(show_header=False, box=None)
        summary.add_column(style="dim")
        summary.add_column()
        summary.add_row(self._text("batch_cli_books_limit", "Books / simultaneous"), f"{report.get('book_count', 0)} / {report.get('book_limit', 0)}")
        summary.add_row(self._text("batch_cli_phase_budgets", "API phase budgets"), self._phase_summary(report.get("phase_budgets", {})))
        summary.add_row(self._text("batch_cli_total_concurrency", "Total API concurrency"), str(report.get("total_concurrency", 0)))
        term = report.get("terminology", {})
        summary.add_row(self._text("batch_cli_glossary", "Glossary"), str(term.get("name") or "—"))
        summary.add_row(self._text("batch_cli_glossary_path", "Glossary path"), str(term.get("path") or "—"))
        summary.add_row(self._text("batch_cli_glossary_state", "Enabled / incremental available / used"),
                        " / ".join(self._text("batch_cli_yes", "Yes") if term.get(key) else self._text("batch_cli_no", "No")
                                   for key in ("enabled", "incremental_available", "incremental_used")))
        files = Table(title=self._text("batch_cli_inputs", "Ordered books"), expand=True)
        for name in ("#", self._text("label_cache_recovery_file", "File"), self._text("batch_cli_volume", "Volume"),
                     self._text("batch_cli_series", "Series"), self._text("batch_cli_api_concurrency", "API concurrency")):
            files.add_column(name, overflow="fold")
        for index, book in enumerate(report.get("books", []), 1):
            files.add_row(str(index), str(book.get("name", book.get("input_path", ""))),
                          str(book.get("volume") or "—"), str(book.get("series") or "—"),
                          self._phase_summary(book.get("phase_concurrency", {})))
        notices = [Panel(self._text(f"batch_cli_risk_{risk.get('code', '')}", str(risk.get("message", risk.get("code", ""))))
                         .replace("{total}", str(report.get("total_concurrency", 0)))
                         .replace("{threshold}", str(report.get("warning_threshold", 100))),
                         border_style="yellow") for risk in report.get("risks", [])]
        errors = [Panel(str(error), border_style="red") for book in report.get("books", [])
                  for error in book.get("errors", [])]
        return Group(Panel(summary, title=self._text("batch_preflight_title", "Pre-flight Check")),
                     *notices, files, *errors)

    def _phase_summary(self, values: dict) -> str:
        return " / ".join(f"{self._text(f'batch_cli_phase_{phase}', phase)}: {count}" for phase, count in values.items())

    def _enqueue(self, approved: dict, queue_file: str | None) -> int:
        from ModuleFolders.Service.TaskQueue.QueueManager import QueueManager, QueueTaskItem

        manager = QueueManager()
        if queue_file:
            manager.load_tasks(queue_file)
        item = QueueTaskItem.from_batch(approved)
        if not manager.add_task(item):
            self.console.print("Batch could not be added to the queue", style="red", markup=False)
            return 2
        self.console.print_json(json.dumps({
            "task_id": item.task_id, "batch_id": approved["batch_id"], "status": "waiting",
            "book_count": len(approved["books"]), "queue_file": manager.queue_file,
        }, ensure_ascii=False))
        return 0

    def _execute(self, approved: dict, *, interactive: bool, api_key: str | None = None) -> int:
        from ModuleFolders.Service.TaskRuntime.manager import TaskManager

        manager = TaskManager()
        manager.configure(project_root=self.host.PROJECT_ROOT)
        task_id = manager.start_batch(approved, api_key=api_key) if api_key else manager.start_batch(approved)
        if not task_id:
            self.console.print(manager.task_conflict_detail() or "Batch could not be started", style="red", markup=False)
            return 2
        self.console.print(f"task_id: {task_id}", markup=False)
        previous_handler = signal.getsignal(signal.SIGINT)
        stopped = False

        def request_stop(signum: int, frame: Any) -> None:
            nonlocal stopped
            stopped = True
            manager.stop_task(task_id)

        signal.signal(signal.SIGINT, request_stop)
        try:
            if interactive:
                with Live(console=self.console, refresh_per_second=4) as live:
                    while True:
                        snapshot = manager.snapshot_status()
                        live.update(self._status_view(snapshot))
                        if not snapshot.get("running"):
                            break
                        time.sleep(0.25)
            else:
                while True:
                    snapshot = manager.snapshot_status()
                    if not snapshot.get("running"):
                        break
                    time.sleep(0.25)
                self.console.print_json(json.dumps(snapshot, ensure_ascii=False))
        except KeyboardInterrupt:
            stopped = True
            manager.stop_task(task_id)
            snapshot = manager.snapshot_status()
        except BaseException:
            manager.stop_task(task_id)
            raise
        finally:
            signal.signal(signal.SIGINT, previous_handler)
        status = snapshot.get("status")
        return 130 if stopped or status == "stopped" else 0 if status == "completed" else 1

    def _status_view(self, snapshot: dict) -> Group:
        batch = snapshot.get("batch") or {}
        stats = batch.get("stats") or snapshot.get("stats") or {}
        metrics = Table(expand=True)
        for key, fallback in (("label_cache_recovery_progress", "Progress"), ("label_tpm", "TPM"), ("label_rpm", "RPM"),
                              ("batch_cli_configured_concurrency", "Configured concurrency"),
                              ("batch_cli_success_requests", "Successful requests"), ("batch_cli_error_requests", "Failed requests")):
            name = self._text(key, fallback)
            metrics.add_column(name, overflow="fold")
        metrics.add_row(
            f"{float(stats.get('progress', stats.get('totalProgress', 0)) or 0):.1f}%" if stats.get("workload_ready", True) else "—",
            str(stats.get("tpm", 0)), str(stats.get("rpm", 0)),
            str(stats.get("configured_concurrency", 0)), str(stats.get("success_requests", 0)) if stats.get("workload_ready", True) else "—",
            str(stats.get("error_requests", 0)) if stats.get("workload_ready", True) else "—",
        )
        books = Table(expand=True)
        for name in (self._text("label_cache_recovery_file", "Book"), self._text("batch_cli_phase", "Stage"),
                     self._text("label_status", "Status"), self._text("label_error_content", "Error")):
            books.add_column(name, overflow="fold")
        for book in batch.get("children", batch.get("books", [])):
            books.add_row(str(book.get("name", book.get("input_path", ""))),
                          self._text(f"batch_cli_phase_{book.get('phase', '')}", str(book.get("phase", ""))),
                          self._text(f"batch_cli_state_{book.get('status', '')}", str(book.get("status", ""))),
                          str(book.get("error") or ""))
        status = self._text(f"batch_cli_state_{snapshot.get('status', '')}", str(snapshot.get("status", "")))
        return Group(Panel(metrics, title=f"{snapshot.get('task_id')} — {status}"), books)

    def show_queue_snapshot(self, snapshot: dict) -> None:
        final = snapshot.get("status") in {"completed", "partial", "failed", "stopped", "cancelled", "interrupted"}
        if not self.console.is_terminal:
            if final:
                self.console.print_json(json.dumps(snapshot, ensure_ascii=False))
            return
        view = self._status_view({"task_id": snapshot.get("task_id"), "status": snapshot.get("status"), "batch": snapshot})
        if self._queue_live is None:
            self._queue_live = Live(view, console=self.console, refresh_per_second=4)
            self._queue_live.start(refresh=True)
        else:
            self._queue_live.update(view, refresh=True)
        if final:
            self._queue_live.stop()
            self._queue_live = None
