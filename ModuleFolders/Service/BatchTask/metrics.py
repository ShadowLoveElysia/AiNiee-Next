"""Aggregate raw, sequenced book events without depending on a UI transport."""
from __future__ import annotations

from collections import deque
import copy
import threading
import time
from typing import Any, Callable


_TERMINAL = frozenset({"completed", "failed", "stopped", "cancelled", "interrupted"})
_ACTIVE = frozenset({"starting", "running", "translating", "polishing", "stopping"})
_COUNTERS = ("success_requests", "error_requests", "total_requests", "token")


def _number(value: Any, default: float = 0) -> float:
    try:
        value = float(value)
        return max(0, value) if value < float("inf") else default
    except (TypeError, ValueError, OverflowError):
        return default


class BatchMetrics:
    """Retain completed books and phase baselines; ignore stale run/sequence events."""

    def __init__(self, approved: dict, *, clock: Callable[[], float] = time.monotonic):
        self._lock = threading.RLock()
        self._clock = clock
        self.parent_id = str(approved.get("batch_id") or approved.get("task_id") or "")
        self.status = "starting"
        self._books: dict[str, dict] = {}
        self._recent: deque[tuple[float, int, int, str]] = deque()
        self._last_progress = 0.0
        self._task_type = approved.get("task_type", "translate")
        for index, book in enumerate(approved.get("books", ())):
            child_id = str(book.get("child_id") or f"book-{index + 1}")
            phases = ("translate", "polish") if self._task_type == "all_in_one" else (self._task_type,)
            total = book.get("work_total", book.get("source_work_total"))
            self._books[child_id] = {
                "child_id": child_id,
                "input_path": book.get("input_path", ""),
                "output_path": book.get("output_path", ""),
                "volume": book.get("volume"),
                "series": book.get("series", ""),
                "status": "waiting", "phase": phases[0], "run_id": None,
                "seq": -1, "error": None, "history": [], "started_at": None, "finished_at": None,
                "phase_concurrency": copy.deepcopy(book.get("phase_concurrency", {})),
                "configured_concurrency": 0, "history_counters": {key: 0 for key in _COUNTERS},
                "counter_baselines": {key: 0 for key in _COUNTERS},
                "phases": {
                    phase: {"work_total": None if total is None else _number(total), "work_completed": 0,
                            "work_unit": book.get("work_unit", "lines"), "status": "waiting",
                            "started_at": None, "finished_at": None,
                            **{name: 0 for name in _COUNTERS}, "seen_stats": False}
                    for phase in phases
                },
            }
        self._restore_highwater(approved.get("resume_snapshot"))

    def _restore_highwater(self, snapshot: dict | None) -> None:
        if not isinstance(snapshot, dict):
            return
        previous_id = snapshot.get("batch_id", snapshot.get("task_id"))
        if previous_id is not None and str(previous_id) != self.parent_id:
            return
        stats = snapshot.get("stats") if isinstance(snapshot.get("stats"), dict) else snapshot
        self._last_progress = min(100, _number(stats.get("progress")))
        for previous in snapshot.get("children", snapshot.get("books", [])):
            if not isinstance(previous, dict):
                continue
            book = self._books.get(str(previous.get("child_id", "")))
            if book is None:
                continue
            counters = previous.get("stats") if isinstance(previous.get("stats"), dict) else previous
            book["history_counters"] = {
                key: int(_number(counters.get(key, counters.get("total_tokens", 0) if key == "token" else 0)))
                for key in _COUNTERS
            }
            stages = previous.get("stages", [])
            if not stages and len(book["phases"]) == 1:
                stages = [{"phase": next(iter(book["phases"])), **counters}]
            for stage in stages:
                if not isinstance(stage, dict) or stage.get("phase") not in book["phases"]:
                    continue
                current = book["phases"][stage["phase"]]
                if stage.get("work_total") is not None:
                    current.update(work_total=_number(stage["work_total"]),
                                   work_unit=stage.get("work_unit", current["work_unit"]))
                completed = _number(stage.get("work_completed"))
                current["work_completed"] = min(current["work_total"], completed) if current["work_total"] is not None else completed

    def begin_run(self, child_id: str, run_id: str) -> None:
        with self._lock:
            book = self._books[child_id]
            if book["run_id"] != str(run_id):
                book.update(run_id=str(run_id), seq=-1, status="starting")
                self._record_status(book)

    def set_work_plan(self, child_id: str, total: int, unit: str, completed: dict | None = None, cached_counters: dict | None = None) -> None:
        with self._lock:
            book = self._books[child_id]
            for phase, stage in book["phases"].items():
                if stage["work_total"] is None:
                    stage.update(work_total=_number(total), work_unit=unit)
                stage["work_completed"] = min(stage["work_total"], max(stage["work_completed"], _number((completed or {}).get(phase, 0))))
            # Disk counters describe the worker's actual baseline. Confirmed IPC counters
            # can be newer; keep those totals while counting new calls from the disk baseline.
            book["counter_baselines"] = {key: int(_number((cached_counters or {}).get(key, 0))) for key in _COUNTERS}
            book["history_counters"] = {key: max(book["history_counters"][key], book["counter_baselines"][key]) for key in _COUNTERS}

    def _record_status(self, book: dict) -> None:
        now = time.time()
        stage = book["phases"][book["phase"]]
        if book["status"] in _ACTIVE:
            book["started_at"] = book["started_at"] or now
            stage["started_at"] = stage["started_at"] or now
        stage["status"] = book["status"]
        if book["status"] in _TERMINAL:
            book["finished_at"] = now
            stage["finished_at"] = now
        book["history"].append({"timestamp": now, "phase": book["phase"], "status": book["status"],
                                "seq": book["seq"], "message": book["error"] or ""})
        del book["history"][:-64]

    def apply_event(self, event: dict) -> bool:
        """Apply cumulative raw snapshots; sequence ordering spans all phases of a run."""
        with self._lock:
            parent_id = str(event.get("parent_id", event.get("task_id", "")))
            if self.parent_id and parent_id != self.parent_id:
                return False
            book = self._books.get(str(event.get("child_id", "")))
            if book is None:
                return False
            run_id = str(event.get("run_id", event.get("attempt_id", "")))
            if not run_id:
                return False
            if book["run_id"] is None:
                book["run_id"] = run_id
            if book["run_id"] != run_id:
                return False
            seq = event.get("seq", event.get("sequence"))
            if isinstance(seq, bool) or not isinstance(seq, int) or seq <= book["seq"]:
                return False
            if book["status"] in _TERMINAL:
                return False
            phase = str(event.get("phase") or book["phase"])
            if phase not in book["phases"]:
                return False
            # An earlier phase cannot overwrite the current one after its handoff.
            phase_names = list(book["phases"])
            if phase_names.index(phase) < phase_names.index(book["phase"]):
                return False
            payload = event.get("payload", event.get("data", {}))
            if not isinstance(payload, dict):
                return False
            previous = (book["status"], book["phase"], book["error"])
            if phase != book["phase"]:
                prior = book["phases"][book["phase"]]
                prior.update(status="completed" if prior["work_total"] is not None and prior["work_completed"] >= prior["work_total"] else "partial",
                             finished_at=time.time())
            book["seq"] = seq
            book["phase"] = phase
            incoming_status = payload.get("status", event.get("status"))
            if incoming_status in _TERMINAL | _ACTIVE | {"waiting"}:
                book["status"] = incoming_status
            if payload.get("error") or payload.get("error_summary"):
                book["error"] = str(payload.get("error") or payload.get("error_summary"))[:2000]
            concurrency = payload.get("configured_concurrency", payload.get("concurrency"))
            if concurrency is not None:
                book["configured_concurrency"] = int(_number(concurrency))
            elif book["status"] in _ACTIVE:
                book["configured_concurrency"] = int(_number(book["phase_concurrency"].get(phase, 0)))
            stats = book["phases"][phase]
            if any(key in payload for key in _COUNTERS):
                request_delta = token_delta = 0
                for name in _COUNTERS:
                    if name not in payload:
                        continue
                    previous_count = stats[name]
                    baseline = book["counter_baselines"][name] if phase == next(iter(book["phases"])) else 0
                    stats[name] = max(previous_count, max(0, int(_number(payload[name])) - baseline))
                    if stats["seen_stats"]:
                        if name == "total_requests":
                            request_delta = stats[name] - previous_count
                        elif name == "token":
                            token_delta = stats[name] - previous_count
                # A recovered cache's initial cumulative counters belong to history,
                # not to the latest sixty seconds of this execution.
                if request_delta or token_delta:
                    self._recent.append((self._clock(), request_delta, token_delta, book["child_id"]))
                stats["seen_stats"] = True
            total = payload.get("work_total")
            if total is not None and stats["work_total"] is None:
                stats["work_total"] = _number(total)
                stats["work_unit"] = payload.get("work_unit", stats["work_unit"])
                # Integrated work is reserved for both phases before handoff.
                for other in book["phases"].values():
                    if other["work_total"] is None:
                        other["work_total"] = _number(total)
                        other["work_unit"] = stats["work_unit"]
            completed = payload.get("work_completed")
            if completed is not None and stats["work_total"] is not None:
                stats["work_completed"] = min(stats["work_total"], max(stats["work_completed"], _number(completed)))
            if previous != (book["status"], book["phase"], book["error"]):
                self._record_status(book)
            return True

    def set_book_status(self, child_id: str, status: str, *, error: str | None = None, phase: str | None = None) -> None:
        """Allow the scheduler to finalize a failed spawn without inventing work."""
        with self._lock:
            book = self._books[child_id]
            if book["status"] in _TERMINAL:
                return
            previous = (book["status"], book["phase"], book["error"])
            book["status"] = status
            if phase in book["phases"]:
                book["phase"] = phase
            if error:
                book["error"] = str(error)[:2000]
            if status in _ACTIVE:
                book["configured_concurrency"] = int(_number(book["phase_concurrency"].get(book["phase"], 0)))
            if previous != (book["status"], book["phase"], book["error"]):
                self._record_status(book)

    def _expire(self) -> None:
        cutoff = self._clock() - 60
        while self._recent and self._recent[0][0] <= cutoff:
            self._recent.popleft()

    def _summary(self, books: list[dict], child_id: str | None = None) -> dict:
        phases = [phase for book in books for phase in book["phases"].values()]
        known = all(phase["work_total"] is not None for phase in phases)
        total = sum(phase["work_total"] or 0 for phase in phases)
        completed = sum(phase["work_completed"] for phase in phases)
        progress = 100 * completed / total if known and total else 0.0
        if child_id is None:
            self._last_progress = max(self._last_progress, progress)
            progress = self._last_progress
        recent = [sample for sample in self._recent if child_id is None or sample[3] == child_id]
        counters = {name: sum(phase[name] for phase in phases) + sum(book["history_counters"][name] for book in books) for name in _COUNTERS}
        return {
            "progress": progress, "work_total": total, "total_work": total,
            "work_completed": completed, "workload_ready": known,
            "work_unit": phases[0]["work_unit"] if phases else "lines",
            "rpm": sum(sample[1] for sample in recent),
            "tpm": sum(sample[2] for sample in recent),
            "configured_concurrency": sum(book["configured_concurrency"] for book in books if book["status"] in _ACTIVE),
            **counters,
            "failure_requests": counters["error_requests"],
            "total_tokens": counters["token"],
        }

    def child_snapshot(self, child_id: str) -> dict:
        with self._lock:
            self._expire()
            book = self._books[child_id]
            result = {key: copy.deepcopy(value) for key, value in book.items() if key not in {"phases", "seq", "counter_baselines"}}
            result.update(self._summary([book], child_id))
            result["stages"] = [{"phase": phase, **{key: copy.deepcopy(value) for key, value in stats.items() if key != "seen_stats"}}
                                for phase, stats in book["phases"].items()]
            result["stats"] = {key: value for key, value in result.items() if key not in {"stats", "error"}}
            return result

    def snapshot(self) -> dict:
        with self._lock:
            self._expire()
            children = [self.child_snapshot(child_id) for child_id in self._books]
            stats = self._summary(list(self._books.values()))
            return {"task_id": self.parent_id, "batch_id": self.parent_id, "status": self.status,
                    "children": children, "books": children, "stats": stats, **stats}
