"""Bounded book process scheduling shared by terminal, queue and API hosts."""
from __future__ import annotations

import copy
import json
from multiprocessing.connection import Listener
from multiprocessing import AuthenticationError
import os
from pathlib import Path
import secrets
import signal
import subprocess
import sys
import threading
import time
import uuid
from typing import Callable

from ModuleFolders.Service.TaskRuntime.processes import OwnedProcessTree, launch_options, mark_worker_environment
from .metrics import BatchMetrics
from .rate_limit import SharedBatchLimiter


HOST_AUTH_ENV = "AINIEE_BATCH_HOST_AUTH"
MAX_MESSAGE_BYTES = 32 * 1024 * 1024
TERMINAL = frozenset({"completed", "partial", "failed", "stopped", "cancelled", "interrupted"})


class BatchScheduler:
    """Own all book handles and keep their independent failures inside one batch."""

    def __init__(self, approved: dict, project_root: str, *, on_snapshot: Callable | None = None,
                 should_stop: Callable[[], bool] | None = None, worker_python: str | None = None,
                 worker_command: Callable | None = None, api_key: str | None = None):
        self.approved = copy.deepcopy(approved)
        self.project_root = str(Path(project_root).resolve())
        self.on_snapshot = on_snapshot
        self.should_stop = should_stop
        self.worker_python = worker_python or sys.executable
        self.worker_command = worker_command
        self.api_key = api_key
        self.metrics = BatchMetrics(self.approved)
        self.limiter = SharedBatchLimiter()
        self._lock = threading.RLock()
        self._stop = threading.Event()
        self._closed = threading.Event()
        self._active: dict[str, dict] = {}
        self._runs: dict[str, str] = {}
        self._books = {book["child_id"]: book for book in self.approved["books"]}
        self._auth = secrets.token_bytes(32)
        self._listener = None
        self._server = None
        self._started_at = time.time()
        self._parent_pid = os.getppid()
        import psutil
        try:
            self._parent_created = psutil.Process(self._parent_pid).create_time()
        except psutil.Error:
            self._parent_created = None

    def request_stop(self) -> None:
        self._stop.set()

    def _host_alive(self) -> bool:
        import psutil
        try:
            return self._parent_created is not None and psutil.Process(self._parent_pid).create_time() == self._parent_created
        except psutil.Error:
            return False

    def snapshot(self) -> dict:
        result = self.metrics.snapshot()
        result.update(running=result["status"] not in TERMINAL, book_limit=self.approved["book_limit"],
                      task_type=self.approved.get("task_type"), elapsed_time=max(0, time.time() - self._started_at))
        return result

    def _publish(self) -> None:
        if self.on_snapshot is not None:
            self.on_snapshot(self.snapshot())

    def _serve(self) -> None:
        while not self._closed.is_set():
            try:
                connection = self._listener.accept()
            except (OSError, EOFError, AuthenticationError):
                if self._closed.is_set():
                    break
                continue
            threading.Thread(target=self._handle_connection, args=(connection,), daemon=True).start()

    def _handle_connection(self, connection) -> None:
        try:
            with connection:
                if not connection.poll(10):
                    return
                message = json.loads(connection.recv_bytes(MAX_MESSAGE_BYTES))
                response = self._dispatch(message)
                connection.send_bytes(json.dumps(response, ensure_ascii=False, allow_nan=False).encode("utf-8"))
        except (OSError, EOFError, ValueError, KeyError, TypeError):
            # A malformed or disconnected peer cannot change process ownership.
            return

    def _dispatch(self, message: dict) -> dict:
        if not isinstance(message, dict):
            return {"error": "invalid_message"}
        child_id = str(message.get("child_id", ""))
        with self._lock:
            if (message.get("parent_id") != self.approved["batch_id"]
                    or child_id not in self._books or self._runs.get(child_id) != message.get("run_id")):
                return {"error": "stale_worker"}
            kind = message.get("kind")
            if kind == "bootstrap":
                return {"book": self._books[child_id], "task_type": self.approved["task_type"]}
            if kind == "limit":
                return self.limiter.handle(message.get("payload") or {})
            if kind == "event":
                applied = self.metrics.apply_event(message)
                return {"applied": applied, "stop": self._stop.is_set()}
            return {"error": "unsupported_message"}

    def _launch(self, book: dict) -> None:
        child_id = book["child_id"]
        from .preparation import validate_book_source

        try:
            validate_book_source(book)
        except (OSError, ValueError):
            self.metrics.set_book_status(child_id, "failed",
                error="Input changed after preflight; check this book again (input_changed)")
            return
        run_id = str(uuid.uuid4())
        self._runs[child_id] = run_id
        self.metrics.begin_run(child_id, run_id)
        env = os.environ.copy()
        for key in (HOST_AUTH_ENV, "AINIEE_INTERNAL_API_URL", "AINIEE_INTERNAL_AUTH_TOKEN", "AINIEE_WEB_TASK_ID"):
            env.pop(key, None)
        env.update({
            "AINIEE_BATCH_IPC_ADDRESS": json.dumps(list(self._listener.address)),
            "AINIEE_BATCH_IPC_AUTH": self._auth.hex(),
            "AINIEE_BATCH_PARENT_ID": self.approved["batch_id"],
            "AINIEE_BATCH_CHILD_ID": child_id, "AINIEE_BATCH_RUN_ID": run_id,
            "AINIEE_BATCH_SCHEDULER_PID": str(os.getpid()),
            "AINIEE_BACKEND_WORKER": "1", "PYTHONIOENCODING": "utf-8",
        })
        if self.api_key:
            env["AINIEE_WEB_TASK_API_KEY"] = self.api_key
        else:
            env.pop("AINIEE_WEB_TASK_API_KEY", None)
        marker = mark_worker_environment(env, nested=True)
        launched_at = time.time()
        process = None
        try:
            command = (self.worker_command(book, env) if self.worker_command is not None else
                       [self.worker_python, "-m", "ModuleFolders.Service.BatchTask.worker"])
            process = subprocess.Popen(command, cwd=self.project_root, env=env, stdin=subprocess.DEVNULL,
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **launch_options())
            tree = OwnedProcessTree(process, owner_id=marker, launched_at=launched_at)
            self._active[child_id] = {"process": process, "tree": tree}
            self.metrics.set_book_status(child_id, "running")
        except (OSError, ValueError, RuntimeError):
            if process is not None:
                process.kill()
                process.wait(timeout=5)
            self.metrics.set_book_status(child_id, "failed", error="Book process could not be started")

    def _reap(self) -> None:
        for child_id, owned in list(self._active.items()):
            process = owned["process"]
            code = process.poll()
            if code is None:
                continue
            if not owned["tree"].terminate(timeout=2):
                self._stop.set()
                self.metrics.set_book_status(child_id, "stopping", error="Owned descendants are still stopping")
                continue
            current = self.metrics.child_snapshot(child_id)
            if current["status"] not in TERMINAL:
                status = "stopped" if self._stop.is_set() else "completed" if code == 0 else "failed"
                self.metrics.set_book_status(child_id, status,
                    error="Book worker exited before completion" if status == "failed" else None)
            del self._active[child_id]

    def _cleanup(self) -> bool:
        complete = True
        for child_id, owned in list(self._active.items()):
            if owned["tree"].terminate(timeout=5):
                self.metrics.set_book_status(child_id, "stopped")
                del self._active[child_id]
            else:
                complete = False
                self.metrics.set_book_status(child_id, "stopping", error="Owned process cleanup is incomplete")
        return complete

    def run(self) -> dict:
        pending = list(self.approved["books"])
        limit = max(1, min(int(self.approved["book_limit"]), len(pending)))
        self._listener = Listener(("127.0.0.1", 0), family="AF_INET", authkey=self._auth)
        self._server = threading.Thread(target=self._serve, daemon=True)
        self._server.start()
        self.metrics.status = "preparing"
        try:
            if self.approved.get("approval_digest"):
                from .manifest import write_batch_manifest
                write_batch_manifest(self.approved)
            self._publish()
            from ModuleFolders.Service.TaskRuntime.source_conversion import SourceConversionError
            from .preflight import BatchPreflightError
            from .preparation import prepare_work
            executable = []
            for book in pending:
                if self._stop.is_set() or not self._host_alive() or (self.should_stop is not None and self.should_stop()):
                    self.request_stop()
                    break
                try:
                    if book.get("work_total") is None:
                        book.update(prepare_work(book, project_root=self.project_root))
                    self.metrics.set_work_plan(book["child_id"], book["work_total"], book.get("work_unit", "lines"),
                                               book.get("completed_by_phase"), book.get("cached_counters"))
                    executable.append(book)
                except Exception as exc:
                    self.metrics.set_work_plan(book["child_id"], 0, "lines")
                    message = str(exc) if isinstance(exc, (SourceConversionError, BatchPreflightError)) else f"Book preparation failed ({type(exc).__name__})"
                    self.metrics.set_book_status(book["child_id"], "failed", error=message)
                self._publish()
            if not self._stop.is_set():
                pending = executable
                self.metrics.status = "running"
            while pending or self._active:
                if self.should_stop is not None and self.should_stop():
                    self.request_stop()
                if not self._host_alive():
                    self.request_stop()
                with self._lock:
                    self._reap()
                    if self._stop.is_set():
                        self.metrics.status = "stopping"
                        for book in pending:
                            self.metrics.set_book_status(book["child_id"], "cancelled")
                        pending.clear()
                        self._cleanup()
                    else:
                        while pending and len(self._active) < limit:
                            self._launch(pending.pop(0))
                self._publish()
                if pending or self._active:
                    self._stop.wait(.1)
            children = self.metrics.snapshot()["children"]
            succeeded = sum(book["status"] == "completed" for book in children)
            self.metrics.status = ("stopped" if self._stop.is_set() else "completed" if succeeded == len(children)
                                   else "partial" if succeeded else "failed")
        except BaseException:
            self.request_stop()
            for book in pending:
                self.metrics.set_book_status(book["child_id"], "cancelled")
            self.metrics.status = "failed"
            raise
        finally:
            cleaned = self._cleanup()
            if not cleaned:
                self.metrics.status = "stopping"
            self._closed.set()
            self._listener.close()
            self._publish()
        return self.snapshot()


def main() -> int:
    auth = os.environ.pop(HOST_AUTH_ENV, "")
    approved = json.load(sys.stdin)
    output_lock = threading.Lock()

    def publish(snapshot):
        with output_lock:
            sys.stdout.write(json.dumps({"kind": "batch_snapshot", "auth": auth, "snapshot": snapshot},
                                        ensure_ascii=False, allow_nan=False) + "\n")
            sys.stdout.flush()

    scheduler = BatchScheduler(approved, str(Path(__file__).resolve().parents[3]), on_snapshot=publish,
                               api_key=os.environ.pop("AINIEE_WEB_TASK_API_KEY", None))
    if threading.current_thread() is threading.main_thread():
        for signum in (signal.SIGINT, signal.SIGTERM):
            signal.signal(signum, lambda *_: scheduler.request_stop())
    try:
        result = scheduler.run()
    except Exception:
        return 1
    return 0 if result["status"] == "completed" else 130 if result["status"] == "stopped" else 1


if __name__ == "__main__":
    raise SystemExit(main())
