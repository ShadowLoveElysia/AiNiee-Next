"""Validated desktop update handoff; user data lives outside the replaceable bundle."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import uuid
import zipfile

from ModuleFolders.Infrastructure.Update.UpdateManager import UpdateManager
from ModuleFolders.Infrastructure.Update.GuiUpdateArchive import iter_member_paths
from ModuleFolders.Service.TaskRuntime.jobs import CancelledJob

_SCRIPT = r'''
$ErrorActionPreference = 'Stop'
$m = Get-Content -LiteralPath $env:AINIEE_UPDATE_RECEIPT -Raw | ConvertFrom-Json
$target = [IO.Path]::GetFullPath($m.target)
$parent = [IO.Path]::GetFullPath($m.parent)
$stage = [IO.Path]::GetFullPath($m.stage)
$backup = [IO.Path]::GetFullPath($m.backup)
$failed = [IO.Path]::GetFullPath($m.failed)
$control = [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($env:AINIEE_UPDATE_RECEIPT))
$token = [IO.Path]::GetFileName($control)
if ($token -notmatch '^[0-9a-f]{32}$') { throw 'Invalid update token' }
if ([IO.Path]::GetDirectoryName($target) -ne $parent) { throw 'Invalid application directory' }
if ($backup -ne (Join-Path $parent ('.ainiee-previous-' + $token)) -or
    $failed -ne (Join-Path $parent ('.ainiee-failed-' + $token)) -or
    [IO.Path]::GetDirectoryName($stage) -ne (Join-Path $parent ('.ainiee-update-' + $token))) {
  throw 'Invalid update directories'
}
if ([IO.Path]::GetFullPath($m.cancel_file) -ne (Join-Path $control 'cancel') -or
    [IO.Path]::GetFullPath($m.result_file) -ne (Join-Path $control 'result.txt')) { throw 'Invalid update controls' }
foreach ($path in @($target, $stage, $backup, $failed, $control, (Join-Path $target 'backend'))) {
  $cursor = $path
  while ($cursor) {
    if ((Test-Path -LiteralPath $cursor) -and ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      throw 'Linked update path'
    }
    $cursor = [IO.Path]::GetDirectoryName($cursor)
  }
}
if ((Test-Path -LiteralPath $backup) -or (Test-Path -LiteralPath $failed)) { throw 'Update backup already exists' }
foreach ($pidValue in @($m.host_pid, $m.backend_pid)) {
  $owned = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
  if ($owned) { Wait-Process -Id $pidValue -Timeout 600 -ErrorAction SilentlyContinue }
  if (Get-Process -Id $pidValue -ErrorAction SilentlyContinue) { throw 'Application did not exit' }
}
if (Test-Path -LiteralPath $m.cancel_file) { exit 0 }
$oldMoved = @()
$newMoved = @()
$names = @('AiNiee-Next.exe', 'backend')
New-Item -ItemType Directory -Path $backup | Out-Null
try {
  foreach ($name in $names) {
    Move-Item -LiteralPath (Join-Path $target $name) -Destination (Join-Path $backup $name)
    $oldMoved += $name
  }
  foreach ($name in $names) {
    Move-Item -LiteralPath (Join-Path $stage $name) -Destination (Join-Path $target $name)
    $newMoved += $name
  }
  Start-Process -FilePath (Join-Path $target 'AiNiee-Next.exe') -WorkingDirectory $target
} catch {
  New-Item -ItemType Directory -Path $failed | Out-Null
  foreach ($name in $newMoved) { Move-Item -LiteralPath (Join-Path $target $name) -Destination (Join-Path $failed $name) }
  foreach ($name in $oldMoved) { Move-Item -LiteralPath (Join-Path $backup $name) -Destination (Join-Path $target $name) }
  try { 'rolled_back' | Set-Content -LiteralPath $m.result_file -Encoding utf8 }
  catch { Write-Warning 'Unable to write update outcome' }
  throw
}
try { 'completed' | Set-Content -LiteralPath $m.result_file -Encoding utf8 }
catch { Write-Warning 'Unable to write update outcome' }
'''


def _cancelled(cancel) -> None:
    if cancel.is_set():
        raise CancelledJob()


def _ordinary(path: Path) -> None:
    for current in (path.absolute(), *path.absolute().parents):
        if current.is_symlink() or (hasattr(current, 'is_junction') and current.is_junction()):
            raise ValueError('Desktop update paths cannot be links')


def _context() -> tuple[Path, int]:
    if os.name != 'nt' or os.environ.get('AINIEE_DESKTOP') != '1':
        raise RuntimeError('Desktop updates require the local Windows desktop application')
    executable = Path(os.environ.get('AINIEE_DESKTOP_EXE', ''))
    package = Path(os.environ.get('AINIEE_DESKTOP_PACKAGE_DIR', ''))
    _ordinary(executable)
    _ordinary(package)
    if not executable.is_absolute() or executable.name != 'AiNiee-Next.exe' or not executable.is_file():
        raise ValueError('The desktop executable is unavailable')
    if package.resolve() != (executable.parent / 'backend').resolve():
        raise ValueError('The desktop package directory does not match the executable')
    host_pid = int(os.environ.get('AINIEE_DESKTOP_HOST_PID', '0'))
    if host_pid <= 0 or host_pid == os.getpid():
        raise ValueError('The desktop owner is unavailable')
    return executable.resolve(), host_pid


def _verified(path: Path, receipt: dict, cancel, progress) -> None:
    expected = str(receipt.get('sha256', '')).lower()
    if len(expected) != 64 or any(char not in '0123456789abcdef' for char in expected):
        raise ValueError('A release checksum is required')
    _ordinary(path)
    digest = hashlib.sha256()
    completed = 0
    total = path.stat().st_size
    with path.open('rb') as reader:
        for chunk in iter(lambda: reader.read(1024 * 1024), b''):
            _cancelled(cancel)
            digest.update(chunk)
            completed += len(chunk)
            if progress:
                progress({'stage': 'verifying', 'completed': completed, 'total': total,
                          'percent': completed * 100 / max(1, total), 'message': ''})
    if digest.hexdigest() != expected:
        raise ValueError('The desktop update checksum does not match')


def _environment(receipt_path: Path | None = None) -> dict[str, str]:
    names = ('SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'COMSPEC')
    result = {name: os.environ[name] for name in names if name in os.environ}
    if receipt_path:
        result['AINIEE_UPDATE_RECEIPT'] = str(receipt_path)
    return result


def _extract(archive: Path, stage: Path, cancel, progress) -> Path:
    with zipfile.ZipFile(archive) as bundle:
        UpdateManager._validate_update_archive(bundle)
        total = sum(item.file_size for item in bundle.infolist())
        completed = 0
        for item, parts in iter_member_paths(bundle.infolist()):
            _cancelled(cancel)
            target = stage.joinpath(*parts)
            if not target.resolve().is_relative_to(stage.resolve()):
                raise ValueError('The desktop archive escapes its staging directory')
            if item.is_dir():
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with bundle.open(item) as reader, target.open('xb') as writer:
                for chunk in iter(lambda: reader.read(1024 * 1024), b''):
                    _cancelled(cancel)
                    writer.write(chunk)
                    completed += len(chunk)
                    if progress:
                        progress({'stage': 'extracting', 'completed': completed, 'total': total,
                                  'percent': completed * 100 / max(1, total), 'message': ''})
    roots = [path for path in stage.iterdir() if path.is_dir()]
    if len(roots) != 1:
        raise ValueError('Expected one desktop bundle root')
    application = roots[0]
    for required in ('AiNiee-Next.exe', 'backend/runtime/python.exe', 'backend/Tools/TauriShell/backend.py',
                     'backend/Tools/WebUI/dist/index.html', 'backend/build-info.json'):
        if not (application / required).is_file():
            raise ValueError('The desktop update is incomplete')
    return application


def prepare_portable_update(archive: Path, receipt: dict, cancel, progress=None) -> dict:
    executable, host_pid = _context()
    _verified(archive, receipt, cancel, progress)
    parent = executable.parent.parent
    _ordinary(parent)
    token = uuid.uuid4().hex
    staging = parent / ('.ainiee-update-' + token)
    staging.mkdir()
    handoff_started = False
    try:
        application = _extract(archive, staging, cancel, progress)
        info = json.loads((application / 'backend/build-info.json').read_text(encoding='utf-8'))
        expected_commit = receipt.get('commit')
        if expected_commit and info.get('commit', info.get('revision')) != expected_commit:
            raise ValueError('The desktop bundle does not match the selected commit')
        _cancelled(cancel)
        controls = Path(__file__).resolve().parents[2] / 'tmp/gui-update-handoffs' / token
        controls.mkdir(parents=True)
        receipt_path = controls / 'handoff.json'
        manifest = {'target': str(executable.parent), 'parent': str(parent), 'stage': str(application),
                    'backup': str(parent / ('.ainiee-previous-' + token)),
                    'failed': str(parent / ('.ainiee-failed-' + token)),
                    'host_pid': host_pid, 'backend_pid': os.getpid(),
                    'cancel_file': str(controls / 'cancel'), 'result_file': str(controls / 'result.txt')}
        receipt_path.write_text(json.dumps(manifest), encoding='utf-8')
        powershell = Path(os.environ.get('SystemRoot', r'C:\Windows')) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
        _cancelled(cancel)
        process = subprocess.Popen([str(powershell), '-NoProfile', '-NonInteractive', '-Command', _SCRIPT],
                                   cwd=controls, env=_environment(receipt_path), stdin=subprocess.DEVNULL,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                   creationflags=subprocess.CREATE_NO_WINDOW)
        handoff_started = True
        if cancel.is_set():
            (controls / 'cancel').touch()
            process.terminate()
            process.wait(timeout=10)
            handoff_started = False
            raise CancelledJob()
        return {'success': True, 'action': 'restart_to_apply', 'restart_required': True, 'version': receipt.get('version'),
                'message': 'The verified update is ready. Close the desktop application to apply it.'}
    finally:
        if not handoff_started:
            if staging.resolve().parent != parent.resolve() or not staging.name.startswith('.ainiee-update-'):
                raise ValueError('Invalid update staging cleanup path')
            shutil.rmtree(staging)


def launch_installer_update(installer: Path, receipt: dict, cancel, progress=None) -> dict:
    _context()
    _verified(installer, receipt, cancel, progress)
    with installer.open('rb') as reader:
        if reader.read(2) != b'MZ':
            raise ValueError('The installer is not a Windows executable')
    _cancelled(cancel)
    subprocess.Popen([str(installer.resolve())], cwd=installer.parent, env=_environment(),
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     creationflags=subprocess.CREATE_NEW_PROCESS_GROUP)
    return {'success': True, 'action': 'installer_launched', 'restart_required': True, 'version': receipt.get('version'),
            'message': 'The installer has been opened. Complete the installation in its window.'}
