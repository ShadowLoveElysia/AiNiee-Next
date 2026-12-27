"""On-demand installation and supervision of the optional local manga worker."""

import atexit
import ast
from contextlib import contextmanager, nullcontext
import hashlib
import json
import os
import queue
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from zipfile import BadZipFile, ZipFile

import requests

from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from ModuleFolders.Infrastructure.MangaModelCatalog import (
    BUNDLES, CHARSPOT, CHARSPOT_MODES, CHARSPOT_PRESETS, DEFAULT_PRESET, HAYAI_FP32,
    HAYAI_MODELS, MINIMUM_EXTENSION, model_environment,
)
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
_MAX_FONTS = 96 * 1024**2
_MAX_PACKAGE = _MAX_CODE + _MAX_FONTS
_ROOT = Path(__file__).resolve().parents[2]
FP32_EXTENSION = "0.12.0"
CHARSPOT_EXTENSION = "0.13.0"
QUOTE_EXTENSION = "0.14.0"
RECHECK_EXTENSION = "0.16.0"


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
        init = ast.parse(archive.read("ainiee_manga/__init__.py"))
        declared = [node.value.value for node in init.body if isinstance(node, ast.Assign)
                    and isinstance(node.value, ast.Constant) and any(isinstance(t, ast.Name)
                    and t.id == "__version__" for t in node.targets)]
        if declared != versions:
            raise ValueError("Inconsistent module version")
        if not compatible(versions[0]) or not {"ainiee_manga/highres.py", "ainiee_manga/layers.py",
                "ainiee_manga/preview.py", "ainiee_manga/delivery.py", "ainiee_manga/language_session.py",
                "ainiee_manga/bridge/translator.py", "ainiee_manga/language.py","ainiee_manga/bilingual.py"}.issubset(modules):
            raise JobFailure("MANGA_VERSION", f"请安装 {MINIMUM_EXTENSION} 或更高版本的漫画扩展。")
        return versions[0]


def compatible(version, minimum=MINIMUM_EXTENSION):
    return (isinstance(version, str) and bool(re.fullmatch(r"\d{1,5}\.\d{1,5}\.\d{1,5}", version))
            and tuple(map(int, version.split("."))) >= tuple(map(int, minimum.split("."))))


def _verified_installation(manager):
    installed = manager._installed()
    if not installed:
        raise JobFailure("MANGA_MISSING", "请先下载漫画扩展。")
    path, receipt = installed
    with path.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != receipt["sha256"]:
            raise JobFailure("MANGA_ARCHIVE", "漫画扩展校验失败，请重新下载。")
    try:
        version = _inspect(path)
    except JobFailure:
        raise
    except (OSError, ValueError, BadZipFile, RuntimeError, SyntaxError):
        raise JobFailure("MANGA_ARCHIVE", "漫画扩展损坏，请修复。") from None
    if version != receipt.get("version"):
        raise JobFailure("MANGA_VERSION", "扩展版本与安装记录不一致，请修复。")
    return path, version


def verified_package(manager):
    return _verified_installation(manager)[0]


def _charspot_environment(home, version, env, mode, hayai_key):
    from . import comic_hayai, comic_models

    if mode not in CHARSPOT_MODES:
        raise ValueError("Invalid CharSpot mode")
    reason = ""
    if mode != "off":
        if env["AINIEE_MANGA_PRESET"] not in CHARSPOT_PRESETS:
            reason = "preset"
        elif not compatible(version, CHARSPOT_EXTENSION):
            reason = "extension"
        elif not comic_models.charspot_ready(home):
            reason = "missing"
        elif "hayai" not in env["AINIEE_MANGA_ENABLED_MODELS"].split(",") or not comic_hayai.present(home, hayai_key):
            reason = "hayai"
        elif not comic_models.charspot_ready(home, verify=True):
            reason = "invalid"
        else:
            env["AINIEE_MANGA_ENABLED_MODELS"] += "," + CHARSPOT
    effective = "off" if reason else mode
    env["AINIEE_MANGA_CHARSPOT_MODE"] = effective
    env["AINIEE_MANGA_CHARSPOT_FALLBACK"] = reason
    env["AINIEE_MANGA_CHARSPOT_DIR"] = (
        str(comic_models._directory(home, CHARSPOT).absolute()) if effective != "off" else ""
    )


def worker_package(manager, preset, device, hayai_precision, charspot_mode="off"):
    """Resolve the archive and the local reader together before importing any worker modules."""
    from . import comic_hayai

    path, version = _verified_installation(manager)
    env = model_environment(preset, device)
    if hayai_precision not in ("int8", "fp32"):
        raise ValueError("Invalid Hayai precision")
    key, reason = "hayai", ""
    if hayai_precision == "fp32":
        if "hayai" not in BUNDLES[preset]:
            reason = "light"
        elif not compatible(version, FP32_EXTENSION):
            reason = "extension"
        elif not comic_hayai.present(manager.home, HAYAI_FP32):
            reason = "missing"
        else:
            key = HAYAI_FP32
    if "hayai" in BUNDLES[preset] and comic_hayai.directory(manager.home, key).exists():
        try:
            comic_hayai.verify_files(manager.home, key)
        except (OSError, ValueError, BadZipFile, JobFailure, KeyError):
            # Never import a damaged adapter. Leave the original automatic RapidOCR path available.
            reason = "invalid"
            env["AINIEE_MANGA_ENABLED_MODELS"] = ",".join(k for k in BUNDLES[preset] if k != "hayai")
    env["AINIEE_MANGA_HAYAI_HOME"] = str(comic_hayai.directory(manager.home, key))
    env["AINIEE_MANGA_HAYAI_PRECISION"] = HAYAI_MODELS[key].precision
    env["AINIEE_MANGA_SUPPORTS_QUOTES"] = "1" if compatible(version, QUOTE_EXTENSION) else "0"
    env["AINIEE_MANGA_RECHECK"] = "1" if preset == "highres" and compatible(version, RECHECK_EXTENSION) else "0"
    _charspot_environment(manager.home, version, env, charspot_mode, key)
    return path, env, reason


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
        self._hayai_precision = "int8"
        self._active_hayai = None
        self._hayai_fallback = ""
        self._charspot_mode = self._active_charspot = "off"
        self._charspot_fallback = ""
        self._quotes_available = False
        self._recheck = False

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

    def quotes_available(self):
        with self._lock:
            return bool(not self.external() and self._running() and self._connection and self._quotes_available)

    def status(self):
        prefs = get_gui_update_service().preferences()
        with self._lock:
            installed = self._installed()
            running = self._running()
            return {
                "installed": bool(installed), "version": installed[1].get("version", "") if installed else "",
                "minimum_version": MINIMUM_EXTENSION,
                "compatible": bool(installed and compatible(installed[1].get("version"))),
                "hayai_fp32": bool(installed and compatible(installed[1].get("version"), FP32_EXTENSION)),
                "hayai_fp32_minimum": FP32_EXTENSION,
                "hayai_fallback": self._hayai_fallback if running else "",
                "active_hayai": self._active_hayai if running else None,
                "charspot": bool(installed and compatible(installed[1].get("version"), CHARSPOT_EXTENSION)),
                "charspot_minimum": CHARSPOT_EXTENSION,
                "charspot_mode": self._active_charspot if running else "off",
                "charspot_fallback": self._charspot_fallback if running else "",
                "build": installed[1]["sha256"][:12] if installed else "",
                "external": self.external(), "running": running and bool(self._connection),
                "preset": self._preset, "device": self._device,
                "ocr_recheck": bool(running and self._connection and self._recheck),
                "routing": self._routing,
                "stopping": running and not self._connection, "installing": self._installing,
                "channel": prefs["channel"], "source": prefs["source"], "directory": str(self.data),
            }

    def _ensure_idle(self):
        if self.external() or self._running() or self._installing:
            raise JobFailure("MANGA_BUSY", "请先停止运行中的漫画扩展或等待安装完成。")

    @contextmanager
    def maintenance(self):
        with self._lock:
            self._ensure_idle()
            self._installing = True
        try:
            yield
        finally:
            with self._lock:
                self._installing = False

    def manage_models(self, body, cancel, report):
        from .comic_models import install

        idle = body.action in {"repair", "remove"} or body.name in {"gpu", "dependencies", "cuda"}
        with self.maintenance() if idle and body.action != "verify" else nullcontext():
            return install(self.home, body.name, cancel, report, source=body.source, action=body.action)

    def verify(self):
        with self._lock:
            path = verified_package(self)
            installed = self._installed()
            if not installed or path != installed[0]:
                raise JobFailure("MANGA_BUSY", "扩展已变更，请重新校验。")
            return CommittedResult({"version": installed[1]["version"]})

    def install_local(self, wheel, digest):
        digest = (digest or "").lower()
        if not re.fullmatch(r"[a-f0-9]{64}", digest):
            raise ValueError("本地扩展包需通过 --sha256 指定可信的 SHA-256。")
        if wheel.suffix.lower() not in {".whl", ".zip"} or not wheel.is_file() or wheel.stat().st_size > _MAX_PACKAGE:
            raise ValueError("请选择合法的漫画扩展安装包。")
        with self.maintenance():
            self.home.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=self.home) as directory:
                staged = Path(directory) / "local.whl"
                shutil.copyfile(wheel, staged)
                with staged.open("rb") as stream:
                    if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                        raise JobFailure("MANGA_ARCHIVE", "本地扩展校验失败，原版本已保留。")
                try:
                    return self._publish(staged, dict(sha256=digest, source="local", channel="dev"), threading.Event())
                except JobFailure:
                    raise
                except (BadZipFile, ValueError, SyntaxError, RuntimeError) as exc:
                    raise JobFailure("MANGA_ARCHIVE", "本地扩展格式或版本无效。") from exc

    def _publish(self, path, metadata, cancel):
        from ModuleFolders.Service.Agent.ExternalAgentWriterLease import _interprocess_lock

        version = _inspect(path)
        receipt = path.parent / self.receipt.name
        receipt.write_text(json.dumps({**metadata, "version": version}), encoding="utf-8")
        with self._lock, _interprocess_lock(self.receipt):
            if cancel.is_set():
                raise CancelledJob()
            previous = self._installed()
            if previous and previous[1]["sha256"] != metadata["sha256"]:
                prior = path.parent / "previous.json"
                prior.write_text(json.dumps(previous[1]), encoding="utf-8")
                prior.replace(self.home / "previous.json")
            path.replace(self.home / (metadata["sha256"] + ".zip"))
            receipt.replace(self.receipt)
        return CommittedResult({"version": version})

    def install(self, channel, source, cancel, report):
        with self.maintenance():
            return self._download(channel, source, cancel, report)

    def _download(self, channel, source, cancel, report):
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
                metadata = {key: package[key] for key in ("sha256", "commit")}
                return self._publish(path, dict(metadata, channel=channel, source=source), cancel)
        except (JobFailure, CancelledJob):
            raise
        except GuiUpdateError as exc:
            raise JobFailure("MANGA_RELEASE", str(exc)) from None
        except (requests.RequestException, OSError, ValueError, BadZipFile, RuntimeError, SyntaxError):
            raise JobFailure("MANGA_INSTALL", "漫画扩展下载或校验失败，请检查下载源和目录权限。") from None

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
            self.start(translation=translation, preset=self._preset, device=self._device,
                       hayai_precision=self._hayai_precision, charspot_mode=self._charspot_mode)
            self._profile = settings.profile

    def start(self, *, translation=None, preset=DEFAULT_PRESET, device="auto", hayai_precision="int8",
              charspot_mode="off"):
        with self._lock:
            self._ensure_idle()
            path, models, reason = worker_package(self, preset, device, hayai_precision, charspot_mode)
            token = secrets.token_urlsafe(40)
            env = {k: v for k, v in os.environ.items() if k.upper() in {
                "SYSTEMROOT", "WINDIR", "PATH", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "LOCALAPPDATA",
                "APPDATA", "LANG", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY",
            }}
            env["AINIEE_MANGA_TOKEN"] = token
            env.update(models)
            if models["AINIEE_MANGA_RECHECK"] == "1":
                from ModuleFolders.Media.runtime_paths import LOCATION_FILE_ENV, RUNTIME_ROOT_ENV

                for name in (LOCATION_FILE_ENV, RUNTIME_ROOT_ENV, "AINIEE_MEDIA_MODEL_ROOT"):
                    if name in os.environ:
                        env[name] = os.environ[name]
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
                active = startup.get("hayai_precision")
                if active is not None and active != models["AINIEE_MANGA_HAYAI_PRECISION"]:
                    raise ValueError("Unexpected Hayai precision")
                crosscheck = startup.get("charspot_mode", "off")
                if crosscheck not in ("off", models["AINIEE_MANGA_CHARSPOT_MODE"]):
                    raise ValueError("Unexpected CharSpot mode")
            except (TypeError, KeyError, ValueError, queue.Empty):
                process.kill()
                process.wait()
                process.stdin.close()
                process.stdout.close()
                raise JobFailure("MANGA_START", "扩展未能启动，请检查主程序依赖和工程目录权限。") from None
            self._process = process
            self._quotes_available = (
                models["AINIEE_MANGA_SUPPORTS_QUOTES"] == "1" and startup.get("japanese_quotes") is True
            )
            self._recheck = (
                models["AINIEE_MANGA_RECHECK"] == "1" and startup.get("ocr_recheck") is True
                and compatible(startup.get("version"), RECHECK_EXTENSION)
            )
            self._preset, self._device = preset, device
            self._active_hayai = active
            if not active and not reason and hayai_precision == "fp32":
                reason = "dependencies"
            self._hayai_precision, self._hayai_fallback = hayai_precision, reason
            self._charspot_mode, self._active_charspot = charspot_mode, crosscheck
            self._charspot_fallback = models["AINIEE_MANGA_CHARSPOT_FALLBACK"]
            if crosscheck != models["AINIEE_MANGA_CHARSPOT_MODE"]:
                self._charspot_fallback = "invalid" if active else "hayai"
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
