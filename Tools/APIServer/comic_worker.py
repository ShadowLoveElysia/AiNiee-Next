"""Local child process. Only the worker imports the downloaded extension."""

import os
import socket
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from time import sleep
from zipfile import ZipFile

import uvicorn


def main():
    archive, data = map(Path, sys.argv[1:])
    with TemporaryDirectory(dir=archive.parent) as directory:
        with ZipFile(archive) as package:
            for name in package.namelist():
                if name.startswith("ainiee_manga/") and name.endswith(".py"):
                    package.extract(name, directory)
        sys.path.insert(0, directory)
        from ainiee_manga.api import create_app
        from ainiee_manga.desk import WebExecution

        execution = None
        model = os.environ.get("AINIEE_MANGA_VISION_MODEL")
        if model and os.environ.get("AINIEE_MANGA_VISION_KEY") and os.environ.get("AINIEE_MANGA_EDIT_KEY"):
            os.environ["AINIEE_MANGA_MANAGED_ROOT"] = str(Path.cwd().resolve())
            execution = WebExecution(host_root=Path.cwd(), vision_model=model)
        app = create_app(data, os.environ.pop("AINIEE_MANGA_TOKEN"), execution=execution)
        server = uvicorn.Server(uvicorn.Config(app, access_log=False, log_level="error", timeout_graceful_shutdown=2))
        with socket.socket() as channel:
            channel.bind(("127.0.0.1", 0))
            service = Thread(target=server.run, kwargs={"sockets": [channel]}, daemon=True)
            service.start()
            while not server.started:
                if not service.is_alive():
                    return 1
                sleep(0.04)
            print(channel.getsockname()[1], flush=True)
            # Closing the control pipe also shuts down a worker whose parent has crashed.
            sys.stdin.buffer.read(1)
            server.should_exit = True
            service.join()
    return 0


if __name__ == "__main__":
    sys.exit(main())
