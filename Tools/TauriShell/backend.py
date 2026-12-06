"""Run the existing API owner for the desktop shell with a private stdio lifecycle."""
from __future__ import annotations

import argparse
from contextlib import redirect_stdout
import json
import os
from pathlib import Path
import socket
import sys
import threading
import time


HOST = "127.0.0.1"
PORT = 18791
PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _watch_parent(stopping: threading.Event) -> None:
    try:
        for line in sys.stdin:
            if line.strip() == "shutdown":
                break
    finally:
        stopping.set()


def _port_available(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        if sys.platform == "win32":
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            probe.bind((HOST, port))
        except OSError:
            return False
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description="AiNiee desktop backend")
    parser.add_argument("--port", type=int, default=PORT)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Port must be between 1 and 65535.")
    protocol = sys.stdout

    def send(event: str, **fields: object) -> None:
        protocol.write(json.dumps({"event": event, **fields}, ensure_ascii=True) + "\n")
        protocol.flush()

    if not _port_available(args.port):
        send("error", code="port_in_use")
        return 1

    stopping = threading.Event()
    os.chdir(PROJECT_ROOT)
    stop_server = None
    # Only lifecycle messages belong to stdout. Existing library output stays off the IPC channel.
    with redirect_stdout(sys.stderr):
        try:
            from Tools.APIServer.server import get_server, run_server, stop_server

            web_dist = PROJECT_ROOT / "Tools" / "WebUI" / "dist"
            if not (web_dist / "index.html").is_file():
                send("error", code="web_assets_missing")
                return 1
            thread = run_server(HOST, args.port, log_level="critical", serve_web=True, web_dist=str(web_dist))
            # Load native dependencies before starting a blocking Windows stdin reader.
            threading.Thread(target=_watch_parent, args=(stopping,), daemon=True, name="desktop-parent").start()
            deadline = time.monotonic() + 90
            while not stopping.is_set():
                server = get_server()
                if server is not None and server.is_running:
                    break
                if not thread.is_alive() or time.monotonic() >= deadline:
                    send("error", code="backend_start_failed")
                    return 1
                stopping.wait(0.05)
            if stopping.is_set():
                return 0
            send("ready", url=f"http://{HOST}:{args.port}", pid=os.getpid())
            while not stopping.wait(0.25):
                if not thread.is_alive():
                    send("error", code="backend_exited")
                    return 1
            return 0
        except Exception:
            send("error", code="backend_start_failed")
            return 1
        finally:
            if stop_server is not None:
                while not stop_server():
                    time.sleep(0.25)


if __name__ == "__main__":
    raise SystemExit(main())