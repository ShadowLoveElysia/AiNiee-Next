"""Native subtitle presentation only. Inference remains in the live worker."""
from __future__ import annotations

import json
import queue
import sys
import threading


def emit(value):
    print(json.dumps({"type": "overlay_state", **value}, ensure_ascii=False), flush=True)


def run():
    from ModuleFolders.Media.subtitle_window import NativeSubtitleWindow

    commands = queue.Queue(maxsize=64)
    current_command = None
    failed = False

    def report_failure(message):
        nonlocal failed
        failed = True
        emit({"status": "failed", "visible": False, "locked": False,
              "error": message, "command_id": current_command})

    app = NativeSubtitleWindow(on_state=emit, on_error=report_failure)

    def poll():
        nonlocal current_command
        if app.closed:
            return
        for _ in range(32):
            try:
                command = commands.get_nowait()
            except queue.Empty:
                break
            current_command = command.get("command_id")
            try:
                action = command.get("action")
                if action == "close":
                    app.close()
                    return
                if action == "configure":
                    app.configure_overlay(command)
                    emit({**app.state_snapshot(), "command_id": current_command})
                elif action == "history":
                    app.set_history(command.get("items", []))
                elif action == "event":
                    app.accept_caption(command.get("event", {}))
            except Exception as error:
                app.fail(type(error))
                return
        app.root.after(40, poll)

    def read_commands():
        try:
            for line in sys.stdin:
                if len(line) > 1024 * 1024:
                    continue
                try:
                    command = json.loads(line)
                except ValueError:
                    continue
                if isinstance(command, dict):
                    commands.put(command)
        finally:
            commands.put({"action": "close"})

    reader = threading.Thread(target=read_commands, daemon=True, name="subtitle-commands")
    reader.start()
    emit(app.state_snapshot())
    app.root.after(40, poll)
    app.run()
    if not failed:
        emit({"status": "closed", "visible": False, "locked": False, "error": None})
    return 1 if failed else 0


if __name__ == "__main__":
    try:
        raise SystemExit(run())
    except Exception as error:
        emit({"status": "failed", "visible": False, "locked": False,
              "error": f"Native subtitle window could not open ({type(error).__name__})"})
        raise SystemExit(1)
