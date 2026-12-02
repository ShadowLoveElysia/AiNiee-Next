"""Task-scoped delivery of the same controls consumed by the interactive loop."""
from __future__ import annotations

from collections import OrderedDict
import os
import threading
import time
import uuid

from ModuleFolders.Infrastructure.ApiSecurity import INTERNAL_AUTH_ENV, INTERNAL_AUTH_HEADER

CONTROL_KEYS = {
    "pause": "p", "resume": "r", "decrease_threads": "-", "increase_threads": "+",
    "decrease_batch": "[", "increase_batch": "]", "skip_file": "n", "switch_api": "k",
}

ACTION_CAPABILITIES = {
    "pause": "can_pause", "resume": "can_resume", "decrease_threads": "can_adjust_threads",
    "increase_threads": "can_adjust_threads", "decrease_batch": "can_adjust_batch",
    "increase_batch": "can_adjust_batch", "skip_file": "can_skip", "switch_api": "can_switch_api",
}


class ControlConflict(ValueError):
    pass


class ControlMailbox:
    def __init__(self):
        self._lock = threading.RLock()
        self._task_id = None
        self._context = None
        self._state = {}
        self._records = OrderedDict()
        self._closed_contexts = set()

    def ready(self, task_id, context, state=None):
        with self._lock:
            if (task_id, context) in self._closed_contexts:
                raise ControlConflict("Worker control context has already ended")
            if (task_id, context) != (self._task_id, self._context):
                if self._context:
                    self._closed_contexts.add((self._task_id, self._context))
                if task_id != self._task_id:
                    self._closed_contexts = {entry for entry in self._closed_contexts if entry[0] == task_id}
                for record in self._records.values():
                    if record["status"] in {"queued", "delivered"}:
                        record["status"] = "expired"
                self._task_id, self._context = task_id, context
                self._state = {}
            if state is not None:
                self._state = dict(state)

    def submit(self, task_id, action, expected_context_id=None, expected_file=None):
        with self._lock:
            if task_id != self._task_id or not self._context:
                raise ControlConflict("The worker is not ready for interactive controls")
            if action not in CONTROL_KEYS:
                raise ValueError("Unsupported control action")
            if expected_context_id is not None and expected_context_id != self._context:
                raise ControlConflict("The worker control context has changed")
            if self._state.get(ACTION_CAPABILITIES[action]) is False:
                raise ControlConflict("The worker cannot perform this action now")
            if expected_file is not None and expected_file != self._state.get("file"):
                raise ControlConflict("The current file has changed")
            if any(row["status"] in {"queued", "delivered"} for row in self._records.values()):
                raise ControlConflict("Wait for the previous control to be processed")
            record = {"command_id": uuid.uuid4().hex, "task_id": task_id,
                      "context_id": self._context, "action": action, "status": "queued", "state": {}}
            if expected_file is not None and action == "skip_file":
                record["expected_file"] = expected_file
            self._records[record["command_id"]] = record
            while len(self._records) > 100:
                self._records.popitem(last=False)
            return dict(record)

    def poll(self, task_id, context, state=None):
        with self._lock:
            if (task_id, context) != (self._task_id, self._context):
                raise ControlConflict("The worker context has changed")
            if state is not None:
                self._state = dict(state)
            for record in self._records.values():
                if record["status"] in {"queued", "delivered"}:
                    record["status"] = "delivered"
                    return dict(record)
            return None

    def acknowledge(self, task_id, context, command_id, state, applied=None, reason=None):
        with self._lock:
            record = self._records.get(command_id)
            if (not record or (task_id, context) != (self._task_id, self._context)
                    or (task_id, context) != (record["task_id"], record["context_id"])
                    or record["status"] not in {"delivered", "processed", "rejected"}):
                raise ControlConflict("Control no longer belongs to this worker")
            if record["status"] == "delivered":
                desired = {"pause": True, "resume": False}.get(record["action"])
                confirmed = applied is not False and (desired is None or state.get("paused") == desired)
                record["status"] = "processed" if confirmed else "rejected"
                record["state"] = dict(state)
                if reason and not confirmed:
                    record["reason"] = reason
                self._state = dict(state)
            return dict(record)

    def status(self, command_id, active_task_id=None, *, check_owner=False):
        with self._lock:
            if command_id not in self._records:
                raise KeyError(command_id)
            record = self._records[command_id]
            if check_owner and record["task_id"] != active_task_id and record["status"] in {"queued", "delivered"}:
                record["status"] = "expired"
            return dict(record)

    def snapshot(self, task_id):
        with self._lock:
            if task_id != self._task_id or not self._context:
                return None
            commands = (record for record in reversed(self._records.values()) if
                        (record["task_id"], record["context_id"]) == (task_id, self._context))
            latest = next(commands, None)
            return {"context_id": self._context, "state": dict(self._state), "last_command": dict(latest) if latest else None}

    def close(self, task_id, context):
        with self._lock:
            if (task_id, context) == (self._task_id, self._context):
                self._closed_contexts.add((task_id, context))
                for row in self._records.values():
                    if row["status"] in {"queued", "delivered"}:
                        row["status"] = "expired"
                self._context = None
                self._state = {}


mailbox = ControlMailbox()


class WorkerControlClient:
    def __init__(self, endpoint, token, task_id):
        self.endpoint, self.token, self.task_id = endpoint.rstrip("/"), token, task_id
        self.context_id = uuid.uuid4().hex
        self._ready = False
        self._last_poll = 0
        self._command = None
        self._receipt = None
        self._last_notice = 0
        self._processed = set()

    def _transport_failed(self):
        if time.monotonic() - self._last_notice > 30:
            import logging
            logging.getLogger(__name__).warning("Worker control channel unavailable; retrying without replaying delivered controls")
            self._last_notice = time.monotonic()

    @classmethod
    def from_environment(cls):
        task_id = os.environ.get("AINIEE_WEB_TASK_ID")
        endpoint, token = os.environ.get("AINIEE_INTERNAL_API_URL"), os.environ.get(INTERNAL_AUTH_ENV)
        if os.environ.get("AINIEE_BACKEND_WORKER") == "1" and task_id and endpoint and token:
            return cls(endpoint, token, task_id)
        return None

    def _request(self, operation, **payload):
        import requests
        with requests.post(
            f"{self.endpoint}/api/internal/task-control/{operation}",
            headers={INTERNAL_AUTH_HEADER: self.token},
            json={"task_id": self.task_id, "context_id": self.context_id, **payload},
            timeout=0.5, allow_redirects=False, proxies={"http": None, "https": None},
        ) as response:
            response.raise_for_status()
            return response.json()

    def next_key(self, state=None):
        if time.monotonic() - self._last_poll < 0.4:
            return None
        self._last_poll = time.monotonic()
        payload = {"state": state} if state is not None else {}
        try:
            if not self._ready:
                self._request("ready", **payload)
                self._ready = True
            if self._receipt:
                self._request("ack", **self._receipt)
                self._receipt = None
            self._command = self._request("poll", **payload).get("command")
            if self._command and self._command["command_id"] in self._processed:
                self._command = None
                return None
            return CONTROL_KEYS.get(self._command["action"]) if self._command else None
        except (OSError, ValueError):
            self._transport_failed()
            return None

    @property
    def expected_file(self):
        return self._command.get("expected_file") if self._command else None

    def acknowledge(self, *, paused, config, state=None, applied=None, reason=None):
        if self._command:
            self._processed.add(self._command["command_id"])
            if len(self._processed) > 100:
                self._processed = {self._command["command_id"]}
            state = state if state is not None else {
                "paused": paused, "threads": config.actual_thread_counts,
                "lines_limit": config.lines_limit, "tokens_limit": config.tokens_limit,
            }
            self._receipt = {"command_id": self._command["command_id"], "state": state}
            if applied is not None:
                self._receipt.update(applied=applied, reason=reason)
            self._command = None

    def close(self):
        try:
            if self._receipt:
                self._request("ack", **self._receipt)
            if self._ready:
                self._request("close")
        except (OSError, ValueError):
            self._transport_failed()
