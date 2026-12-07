"""Cancellable source publication with rollback and preserved user resources."""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import tempfile
import uuid
import zipfile

from ModuleFolders.Infrastructure.Update.UpdateManager import UpdateManager
from ModuleFolders.Infrastructure.Update.GuiUpdateArchive import iter_member_paths
from ModuleFolders.Service.TaskRuntime.jobs import CancelledJob

_PRIVATE_ROOTS = {".env", ".git", ".agents", ".codex", ".aws", "output", "tmp", "updatetemp", "Update", "__pycache__"}
_PRIVATE_RESOURCES = {"config.json", "profiles", "rules_profiles", "media_overlay.json", ".media_overlay.json.lock", "queue_tasks.json", "queue_operations.log", "task_runs.json", "automation_progress", "MediaRuntime", "MediaRecords"}
_MANAGED_RESOURCES = {"Resource/Version/version.json", "Resource/platforms/preset.json", "Resource/platforms/provider_catalog.json"}


def _cancelled(cancel):
    if cancel.is_set():
        raise CancelledJob()


def _safe_target(root: Path, relative: Path) -> Path:
    target = root / relative
    if not target.resolve().is_relative_to(root):
        raise ValueError("Update destination escapes the application directory")
    current = target
    while current != root:
        if current.is_symlink() or (hasattr(current, "is_junction") and current.is_junction()):
            raise ValueError("Update destination contains a symbolic link or junction")
        current = current.parent
    return target


def _preserved(relative: Path, target: Path) -> bool:
    parts = tuple(part.casefold() for part in relative.parts)
    if not parts or parts[0] in {name.casefold() for name in _PRIVATE_ROOTS} or parts[0].startswith(".venv") or ".gitignore" in parts:
        return True
    if parts[0] == "resource":
        if len(parts) > 1 and parts[1] in {name.casefold() for name in _PRIVATE_RESOURCES}:
            return True
        if target.exists() and relative.as_posix().casefold() not in {name.casefold() for name in _MANAGED_RESOURCES}:
            return True
    return False


def _extract(archive: Path, destination: Path, cancel, progress):
    with zipfile.ZipFile(archive) as package:
        UpdateManager._validate_update_archive(package)
        entries = package.infolist()
        for index, (entry, parts) in enumerate(iter_member_paths(entries)):
            _cancelled(cancel)
            relative = Path(*parts)
            target = _safe_target(destination, relative)
            if entry.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with package.open(entry) as reader, target.open("wb") as writer:
                    while chunk := reader.read(1024 * 1024):
                        _cancelled(cancel)
                        writer.write(chunk)
            progress("extracting", index + 1, len(entries))
    directories = list(destination.iterdir())
    if len(directories) != 1 or not directories[0].is_dir():
        raise ValueError("Update package must contain one application directory")
    source = directories[0]
    if not (source / "ainiee_cli.py").is_file() or not (source / "ModuleFolders").is_dir():
        raise ValueError("Update package does not contain the application")
    if not (source / "Tools/WebUI/dist/index.html").is_file():
        raise ValueError("Update package is missing the new WebUI assets")
    return source


def install_source_archive(archive: Path, project_root: Path, cancel, progress, *, update_state: dict) -> dict:
    root = project_root.resolve()
    parent = root / "tmp/gui-updates"
    if not parent.resolve().is_relative_to(root):
        raise ValueError("Update staging escapes the application directory")
    parent.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="apply-", dir=parent)).resolve()
    if not work.is_relative_to(parent.resolve()):
        raise ValueError("Unsafe update staging directory")
    applied = []
    cleanup = True
    try:
        extracted = work / "extracted"
        extracted.mkdir()
        source = _extract(archive, extracted, cancel, progress)
        info = json.loads((source / "build-info.json").read_text(encoding="utf-8"))
        if info.get("commit", info.get("revision")) != update_state.get("commit"):
            raise ValueError("The update bundle does not match the selected commit")
        files = []
        for file in source.rglob("*"):
            if not file.is_file():
                continue
            relative = file.relative_to(source)
            target = _safe_target(root, relative)
            if not _preserved(relative, target):
                files.append((file, relative, target))
        state_source = work / "gui_update_state.json"
        state_source.write_text(json.dumps(update_state, indent=2) + "\n", encoding="utf-8")
        state_relative = Path("Resource/Version/gui_update_state.json")
        files.append((state_source, state_relative, _safe_target(root, state_relative)))
        for index, (file, relative, target) in enumerate(files):
            _cancelled(cancel)
            _safe_target(root, relative)
            target.parent.mkdir(parents=True, exist_ok=True)
            backup = None
            if target.exists():
                if not target.is_file():
                    raise ValueError("An update destination is not a regular file")
                backup = work / "backup" / relative
                backup.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(target, backup)
            temporary = target.with_name(target.name + ".gui-update-" + uuid.uuid4().hex + ".tmp")
            try:
                shutil.copy2(file, temporary)
                _cancelled(cancel)
                os.replace(temporary, target)
                applied.append((relative, target, backup))
            finally:
                temporary.unlink(missing_ok=True)
            progress("applying", index + 1, len(files))
        _cancelled(cancel)
        return {"success": True, "action": "updated", "restart_required": True}
    except BaseException:
        rollback_errors = []
        for relative, target, backup in reversed(applied):
            try:
                _safe_target(root, relative)
                if backup is None:
                    target.unlink(missing_ok=True)
                else:
                    os.replace(backup, target)
            except (OSError, ValueError) as failure:
                rollback_errors.append(failure)
        if rollback_errors:
            cleanup = False
            raise RuntimeError("Update rollback is incomplete; recovery files remain in tmp/gui-updates") from rollback_errors[0]
        raise
    finally:
        if cleanup and work.is_relative_to(parent.resolve()):
            shutil.rmtree(work)
