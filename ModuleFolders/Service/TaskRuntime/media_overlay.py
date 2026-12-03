"""Session-owned desktop subtitles with a lightweight, isolated Tk worker."""
from __future__ import annotations

import importlib.util
import json
import os
import queue
import subprocess
import sys
import threading
import time

from ModuleFolders.Media.subtitle_window import SUBTITLE_STYLE_FIELDS as STYLE_FIELDS

_CAPTION_EVENTS = frozenset({"transcript", "partial", "caption", "ready", "status", "stopped", "error"})


def desktop_capabilities():
    platform = sys.platform
    display = os.name == "nt" or platform == "darwin" or bool(os.environ.get("DISPLAY"))
    tkinter = importlib.util.find_spec("tkinter") is not None
    reason = None if display and tkinter else "desktop_unavailable" if not display else "tkinter_unavailable"
    return {"platform": platform, "supported": display and tkinter,
            "mouse_passthrough_supported": display and tkinter and (os.name == "nt" or platform == "darwin"),
            "permission_required": True, "reason": reason}


class MediaOverlay:
    def __init__(self):
        self._lock = threading.RLock()
        self._changed = threading.Condition(self._lock)
        self._command_id = 0
        self._acknowledged = 0
        self._process = None
        self._tree = None
        self._outgoing = None
        self._reader = None
        self._writer = None
        self._session_id = None
        self._granted = False
        self._state = {"visible": False, "locked": False, "topmost": True, "status": "closed", "error": None, "style": {}}

    def status(self, session_id):
        with self._lock:
            if self._process is not None and self._process.poll() is not None:
                self._granted = False
                self._state.update(visible=False, locked=False)
                if self._state["status"] not in {"closed", "failed"}:
                    code = self._process.returncode
                    self._state.update(status="failed", error=f"Desktop subtitle worker exited (code {code})")
            return {**self._state, "style": dict(self._state["style"]), "session_id": session_id,
                    "available": desktop_capabilities()["supported"], "permission_granted": self._granted,
                    "running": self._process is not None and self._process.poll() is None}

    def update(self, session_id, changes, *, confirmed=False, history=()):
        if not confirmed:
            raise PermissionError("Confirm access to this host's desktop subtitles")
        if set(changes) - {"visible", "locked", "topmost", "reset_position", "style"}:
            raise ValueError("Unknown desktop subtitle control")
        for key in ("visible", "locked", "topmost", "reset_position"):
            if key in changes and type(changes[key]) is not bool:
                raise ValueError("Desktop subtitle controls must be boolean")
        capabilities = desktop_capabilities()
        if not capabilities["supported"]:
            raise RuntimeError("Desktop subtitles are unavailable on this host")
        from ModuleFolders.Media import preferences

        style = changes.get("style") or {}
        if not isinstance(style, dict) or set(style) - STYLE_FIELDS:
            raise ValueError("Unknown desktop subtitle style")
        if any(type(value) is bool for key, value in style.items() if key in {"opacity", "font_size", "stroke_width", "width", "height"}):
            raise ValueError("Desktop subtitle dimensions must be numeric")
        normalized = {key: preferences.validate_preference(key, value) for key, value in style.items()}
        if changes.get("locked") and not capabilities["mouse_passthrough_supported"]:
            raise ValueError("Mouse passthrough is unavailable on this host")
        with self._lock:
            if self._session_id not in {None, session_id}:
                raise ValueError("Desktop subtitles belong to a different session")
            launched = False
            if self._process is None or self._process.poll() is not None:
                if self._tree is not None and not self._tree.terminate(timeout=2):
                    raise RuntimeError("The previous desktop subtitle worker is still stopping")
                saved = preferences.read_preferences(preferences.SETTINGS_PATH)
                self._state = {"visible": False, "locked": False, "topmost": bool(saved["topmost"]),
                               "status": "starting", "error": None,
                               "style": {key: saved[key] for key in STYLE_FIELDS}}
                self._launch(session_id)
                launched = True
                self._send({"action": "history", "items": list(history)[-32:]})
            self._granted = True
            self._command_id += 1
            command_id = self._command_id
            command = {"action": "configure", "command_id": command_id,
                       "topmost": self._state["topmost"], **changes,
                       "style": {**self._state["style"], **normalized} if launched else normalized}
            self._send(command)
            process = self._process
            deadline = time.monotonic() + 10
            # A successful HTTP response must mean Tk has actually applied the
            # request, rather than merely starting a child that may fail later.
            while self._acknowledged < command_id and self._process is process:
                state = self.status(session_id)
                if not state["running"] or state["status"] == "failed":
                    break
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    stopped = self.close()
                    self._state.update(status="failed" if stopped else "stopping",
                                       error="Desktop subtitle window did not respond; reopen it to retry")
                    break
                self._changed.wait(timeout=min(remaining, .25))
            return self.status(session_id)

    def _launch(self, session_id):
        from ModuleFolders.Media import preferences
        from ModuleFolders.Media.runtime import subprocess_environment
        from .processes import OwnedProcessTree, launch_options, mark_worker_environment

        environment = subprocess_environment()
        marker = mark_worker_environment(environment, nested=True)
        started = time.time()
        options = launch_options()
        if os.name == "nt":
            options["creationflags"] = options.get("creationflags", 0) | subprocess.CREATE_NO_WINDOW
        process = subprocess.Popen([sys.executable, "-X", "utf8", "-u", "-m", "ModuleFolders.Media.overlay_worker"],
            cwd=preferences.PROJECT_ROOT, env=environment, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace", **options)
        try:
            tree = OwnedProcessTree(process, owner_id=marker, launched_at=started)
        except Exception:
            process.terminate()
            try:
                process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=2)
            finally:
                process.stdin.close()
                process.stdout.close()
            raise
        self._process = process
        self._acknowledged = 0
        self._session_id = session_id
        self._tree = tree
        outgoing = queue.Queue(maxsize=64)
        self._outgoing = outgoing
        self._writer = threading.Thread(target=self._write_commands, args=(process, outgoing), daemon=True, name="media-overlay-input")
        self._reader = threading.Thread(target=self._read_state, args=(process,), daemon=True, name="media-overlay-state")
        self._writer.start()
        self._reader.start()

    def _send(self, value):
        if self._outgoing is None:
            return
        try:
            self._outgoing.put(value, timeout=1)
        except queue.Full as exc:
            raise RuntimeError("Desktop subtitle commands are busy") from exc

    @staticmethod
    def _write_commands(process, outgoing):
        try:
            while True:
                command = outgoing.get()
                if command is None or process.poll() is not None:
                    return
                process.stdin.write(json.dumps(command, ensure_ascii=False) + "\n")
                process.stdin.flush()
                if command.get("action") == "close":
                    return
        except (BrokenPipeError, OSError, ValueError, TypeError):
            return
        finally:
            try:
                process.stdin.close()
            except OSError:
                pass

    def _read_state(self, process):
        try:
            with process.stdout:
                for line in process.stdout:
                    if len(line) > 65536:
                        continue
                    try:
                        state = json.loads(line)
                    except ValueError:
                        continue
                    if not isinstance(state, dict) or state.get("type") != "overlay_state":
                        continue
                    with self._lock:
                        if self._process is not process:
                            return
                        for key in ("visible", "locked", "topmost", "status", "error", "style"):
                            if key in state:
                                self._state[key] = state[key]
                        if type(state.get("command_id")) is int:
                            self._acknowledged = max(self._acknowledged, state["command_id"])
                        self._changed.notify_all()
        except (OSError, ValueError):
            return
        finally:
            with self._changed:
                self._changed.notify_all()

    def accept(self, event):
        with self._lock:
            if event.get("type") not in _CAPTION_EVENTS or self._process is None or self._process.poll() is not None:
                return
            payload = {key: event[key] for key in ("type", "source_text", "translated_text", "message") if key in event}
            try:
                self._outgoing.put_nowait({"action": "event", "event": payload})
            except queue.Full:
                # Streaming updates may be dropped while Tk is repainting. Control
                # messages retain their place and subsequent captions recover.
                return

    def clear_history(self):
        with self._lock:
            if self._process is not None and self._process.poll() is None:
                self._send({"action": "history", "items": []})

    def close(self):
        with self._lock:
            process, tree = self._process, self._tree
            self._state.update(status="stopping")
            if process is not None and process.poll() is None:
                try:
                    self._send({"action": "close"})
                    process.wait(timeout=2)
                except (RuntimeError, subprocess.TimeoutExpired):
                    pass
            if tree is not None and not tree.terminate(timeout=2):
                return False
            if self._outgoing is not None:
                try:
                    self._outgoing.put_nowait(None)
                except queue.Full:
                    pass
            self._process = self._tree = self._outgoing = None
            self._session_id = None
            self._granted = False
            self._state.update(status="closed", visible=False, locked=False, error=None)
            self._changed.notify_all()
            return True
