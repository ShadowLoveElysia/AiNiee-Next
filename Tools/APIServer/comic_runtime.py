"""On-demand installation and supervision of the optional local manga worker."""

import atexit
import hashlib
import json
import os
import queue
import re
import secrets
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from zipfile import BadZipFile, ZipFile

import requests

from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from ModuleFolders.Infrastructure.MangaModelCatalog import DEFAULT_PRESET, model_environment
from ModuleFolders.Infrastructure.Update.GuiUpdateArchive import iter_member_paths
from ModuleFolders.Service.TaskRuntime.activities import register_activity
from ModuleFolders.Service.TaskRuntime.GuiUpdateService import (
    GuiUpdateError,
    get_gui_update_service,
)
from ModuleFolders.Service.TaskRuntime.jobs import (
    CancelledJob,
    CommittedResult,
    JobFailure,
)
from ModuleFolders.Service.TaskRuntime.processes import launch_options
from Tools.APIServer.comic_settings import ImageSettings, TranslationSetup, environment_settings
from Tools.APIServer.comic_worker import FONT_FILES, FONT_RESOURCES

_MAX_CODE = 16 * 1024**2
_MAX_FONTS = 80 * 1024**2
_MAX_PACKAGE = _MAX_CODE + _MAX_FONTS
_ROOT = Path(__file__).resolve().parents[2]


def _inspect(path: Path) -> str:
    with ZipFile(path) as archive:
        versions = []
        modules = set()
        total = 0
        fonts = set()
        font_size = 0
        for entry, parts in iter_member_paths(archive.infolist()):
            if entry.flag_bits & 1 or entry.external_attr >> 28 == 10:
                raise ValueError("Unsafe module archive")
            if entry.filename in FONT_RESOURCES:
                font_size += entry.file_size
                cap = 32 * 1024**2 if parts[-1] in FONT_FILES else 64 * 1024
                if not 0 < entry.file_size <= cap or font_size > _MAX_FONTS:
                    raise ValueError("Invalid font resource size")
                fonts.add(parts[-1])
                continue
            total += entry.file_size
            if total > _MAX_CODE:
                raise ValueError("Oversized module archive")
            if parts[0] == "ainiee_manga" and entry.filename.endswith(".py"):
                modules.add(entry.filename)
            elif re.fullmatch(r"ainiee_manga-\d+\.\d+\.\d+\.dist-info", parts[0]):
                if parts[1:] == ("METADATA",):
                    versions.append(parts[0].removeprefix("ainiee_manga-").removesuffix(".dist-info"))
            elif not entry.is_dir():
                raise ValueError("Unexpected module archive member")
        if fonts and ("NOTICE.md" not in fonts or any(license_file not in fonts
                      for font, license_file in FONT_FILES.items() if font in fonts)):
            raise ValueError("Missing bundled font notice")
        if len(versions) != 1 or not {"ainiee_manga/__init__.py", "ainiee_manga/api.py",
                                     "ainiee_manga/cli.py"}.issubset(modules) or archive.testzip():
            raise ValueError("Incomplete module archive")
        return versions[0]


def verified_package(manager):
    installed = manager._installed()
    if not installed:
        raise JobFailure("MANGA_MISSING", "请先下载漫画扩展。")
    path, receipt = installed
    with path.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != receipt["sha256"]:
            raise JobFailure("MANGA_ARCHIVE", "漫画扩展校验失败，请重新下载。")
    _inspect(path)
    return path


class MangaRuntime:
    def __init__(self, home: Path):
        self.home = home
        self.data = home / "projects"
        self.receipt = home / "installed.json"
        self._lock = threading.RLock()
        self._process = None
        self._connection = None
        self._routing = {}
        self._cloud = False
        self._profile = ""
        self._installing = False
        self._preset = DEFAULT_PRESET
        self._device = "auto"

    @staticmethod
    def external():
        return bool(os.environ.get("AINIEE_MANGA_TOKEN"))

    def _installed(self):
        try:
            value = json.loads(self.receipt.read_text(encoding="utf-8"))
            if not isinstance(value, dict) or not re.fullmatch(r"[0-9a-f]{64}", str(value.get("sha256"))):
                return None
            archive = self.home / (value["sha256"] + ".zip")
            if archive.is_file() and archive.stat().st_size <= _MAX_PACKAGE:
                return archive, value
        except (OSError, ValueError):
            return None
        return None

    def _running(self):
        if self._process and self._process.poll() is not None:
            self._process.stdin.close()
            self._process.stdout.close()
            self._process = self._connection = None
            self._routing = {}
            self._cloud = False
            self._profile = ""
        return self._process is not None

    def endpoint(self):
        if self.external():
            return os.environ["AINIEE_MANGA_TOKEN"], os.environ.get("AINIEE_MANGA_PORT", "8767")
        with self._lock:
            if self._running() and self._connection:
                return self._connection
            return "", ""

    def status(self):
        prefs = get_gui_update_service().preferences()
        with self._lock:
            installed = self._installed()
            running = self._running()
            return {
                "installed": bool(installed), "version": installed[1].get("version", "") if installed else "",
                "external": self.external(), "running": running and bool(self._connection),
                "preset": self._preset, "device": self._device,
                "routing": self._routing,
                "stopping": running and not self._connection, "installing": self._installing,
                "channel": prefs["channel"], "source": prefs["source"], "directory": str(self.data),
            }

    def _ensure_idle(self):
        if self.external() or self._running() or self._installing:
            raise JobFailure("MANGA_BUSY", "请先停止运行中的漫画扩展或等待安装完成。")

    def install(self, channel, source, cancel, report):
        with self._lock:
            self._ensure_idle()
            self._installing = True
        try:
            updater = get_gui_update_service()
            prefs = updater.preferences()
            if (channel, source) != (prefs["channel"], prefs["source"]):
                raise JobFailure("MANGA_SETTINGS_CHANGED", "更新偏好已改变，请刷新后再试。")
            report({"stage": "resolving"})
            package = updater.manga_package(channel, source)
            if package["size"] > _MAX_PACKAGE:
                raise JobFailure("MANGA_ARCHIVE", "漫画扩展包过大。")
            self.home.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=self.home) as directory:
                stage = Path(directory)
                path = updater.download_verified(package, source, stage, cancel, report)
                version = _inspect(path)
                metadata = {key: package[key] for key in ("sha256", "commit")}
                metadata.update(version=version, channel=channel, source=source)
                receipt = stage / self.receipt.name
                receipt.write_text(json.dumps(metadata), encoding="utf-8")
                if cancel.is_set():
                    raise CancelledJob()
                with self._lock:
                    path.replace(self.home / (package["sha256"] + ".zip"))
                    receipt.replace(self.receipt)
                return CommittedResult({"version": version})
        except GuiUpdateError as exc:
            raise JobFailure("MANGA_RELEASE", str(exc)) from None
        except (requests.RequestException, OSError, ValueError, BadZipFile, RuntimeError):
            raise JobFailure("MANGA_INSTALL", "漫画扩展下载或校验失败，请检查下载源和目录权限。") from None
        finally:
            with self._lock:
                self._installing = False

    def matches_profile(self):
        with self._lock:
            return not self._profile or self._profile == profiles.get_active_profile_name()

    def enable_translation(self, body: TranslationSetup, caller):
        with self._lock:
            # Only a local review worker can be upgraded. Never interrupt a translation job.
            if self.external() or not self._running() or not self._connection or self._cloud:
                raise JobFailure("MANGA_BUSY", "请刷新漫画扩展状态。")
            settings = ImageSettings(self.status())
            translation = settings.resolve(body)
            if body.save:
                try:
                    settings.save(body, translation, caller)
                except OSError:
                    raise JobFailure("MANGA_SAVE", "无法写入当前配置文件。") from None
            if not self.stop():
                raise JobFailure("MANGA_BUSY", "请等待漫画扩展停止后重试。")
            self.start(translation=translation, preset=self._preset, device=self._device)
            self._profile = settings.profile

    def start(self, *, translation=None, preset=DEFAULT_PRESET, device="auto"):
        with self._lock:
            self._ensure_idle()
            path = verified_package(self)
            token = secrets.token_urlsafe(40)
            env = {k: v for k, v in os.environ.items() if k.upper() in {
                "SYSTEMROOT", "WINDIR", "PATH", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "LOCALAPPDATA",
                "APPDATA", "LANG", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY",
            }}
            env["AINIEE_MANGA_TOKEN"] = token
            env.update(model_environment(preset, device))
            if translation is None:
                translation = environment_settings(os.environ)
            if translation:
                env.update(translation)
            flags = launch_options()
            if os.name == "nt":
                flags["creationflags"] |= subprocess.CREATE_NO_WINDOW
            process = subprocess.Popen(
                [sys.executable, "-I", "-B", "-X", "utf8", str(Path(__file__).with_name("comic_worker.py")),
                 str(path), str(self.data)], env=env, cwd=_ROOT, stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, **flags,
            )
            ready = queue.Queue(maxsize=1)
            reader = threading.Thread(target=lambda: ready.put(process.stdout.readline(2048)), daemon=True)
            reader.start()
            try:
                startup = json.loads(ready.get(timeout=20))
                port = int(startup["port"])
                if not 0 < port < 65536 or process.poll() is not None:
                    raise ValueError("Invalid startup response")
                if startup["ready"] is not bool(translation):
                    raise ValueError("Unexpected worker configuration")
            except (TypeError, KeyError, ValueError, queue.Empty):
                process.kill()
                process.wait()
                process.stdin.close()
                process.stdout.close()
                raise JobFailure("MANGA_START", "扩展未能启动，请检查主程序依赖和工程目录权限。") from None
            self._process = process
            self._preset, self._device = preset, device
            self._connection = token, str(port)
            self._routing = {role.lower(): {"url": env[f"AINIEE_MANGA_{role}_URL"],
                                            "model": env[f"AINIEE_MANGA_{role}_MODEL"]}
                             for role in ("VISION", "EDIT")} if translation else {}
            self._cloud = startup.get("ready") is True

    def active(self):
        with self._lock:
            return self._running()

    def stop(self):
        with self._lock:
            if self._running() and self._connection:
                self._connection = None
                self._process.stdin.close()
                try:
                    self._process.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    # Let an in-flight job finish writing its receipts before a new worker can start.
                    return False
            return not self._running()


runtime = MangaRuntime(Path.home() / ".ainiee-next" / "manga")
register_activity("manga_worker", runtime.active, runtime.stop)
atexit.register(runtime.stop)
