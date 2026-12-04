"""Four bounded read-only checks against configuration or an existing task summary."""
from __future__ import annotations

from copy import deepcopy
import hashlib
from importlib import metadata
import os
from pathlib import Path

from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from .cache_editing import cache_path

CHECK_IDS = ('paths', 'cache', 'configuration', 'dependencies')


def trusted_context(config, task_id=None):
    from .manager import TaskManager
    from .task_records import list_records
    target = {'input_path': config.get('label_input_path'), 'output_path': config.get('label_output_path')}
    if task_id:
        record = next((row for row in list_records(TaskManager()) if row.get('task_id') == task_id), None)
        if record is None:
            raise KeyError('Unknown diagnostic task')
        target = {key: deepcopy(record.get(key)) for key in ('input_path', 'output_path', 'task_type')}
    elif target['input_path']:
        from ModuleFolders.UserInterface.ConfigExperience import calculate_output_path
        target['output_path'] = calculate_output_path(config, target['input_path'])
    return {**target, 'revision': profiles.config_revision(config)}


def _path(value):
    if not isinstance(value, str) or not value.strip():
        return None
    path = Path(value).expanduser()
    if any(part.is_symlink() for part in (path, *path.parents)):
        raise ValueError('Symbolic links are not inspected')
    return path


def _paths(context, config):
    source = _path(context.get('input_path'))
    output = _path(context.get('output_path'))
    if source is None or output is None:
        return 'unknown', 'Select an input and output before checking path access.'
    if not source.exists():
        return 'fail', 'The selected input no longer exists.'
    if not os.access(source, os.R_OK):
        return 'fail', 'The selected input is not readable.'
    parent = next((part for part in (output, *output.parents) if part.exists()), None)
    if parent is None or not parent.is_dir() or not os.access(parent, os.W_OK):
        return 'fail', 'The output directory or its nearest existing parent is not writable.'
    return 'pass', 'The selected input exists and output-parent access is available; no file was written.'


def _cache(context, config):
    output = _path(context.get('output_path'))
    if output is None:
        return 'unknown', 'No trusted output directory is selected.'
    fingerprints = []
    for variant in ('main', 'proofread'):
        path = cache_path(output, variant)
        _path(str(path))
        if path.exists():
            stat = path.stat()
            if not path.is_file() or stat.st_size == 0:
                return 'fail', 'A cache entry is empty or is not a regular file.'
            fingerprint = hashlib.sha256(f'{stat.st_size}:{stat.st_mtime_ns}:{stat.st_ino}'.encode()).hexdigest()[:16]
            fingerprints.append(f'{variant} metadata={fingerprint}, bytes={stat.st_size}')
    if not fingerprints:
        return 'unknown', 'No existing cache is present; this may be expected before the first run.'
    return 'unknown', '; '.join(fingerprints) + '. Metadata only: cache contents and source identity were not inspected.'


def _configuration(context, config):
    from .system_management import validate_settings
    with profiles.config_transaction():
        root = profiles.load_root_config(strict=True)
        changed_selection = (profiles.get_active_profile_name(root) != profiles.get_active_profile_name(config) or
                             profiles.get_active_rules_profile_name(root) != profiles.get_active_rules_profile_name(config))
        if changed_selection or profiles.config_revision(config) != context['revision']:
            return 'fail', 'Configuration changed after diagnosis started; reload the incident before retrying.'
    keys = ('user_thread_counts', 'request_timeout', 'retry_count', 'tokens_limit', 'lines_limit')
    result = validate_settings({key: config[key] for key in keys if key in config})
    if not result['valid']:
        return 'fail', 'Invalid configuration fields: ' + ', '.join(sorted(result['errors']))
    return 'pass', 'Selected numeric settings and the captured configuration revision are valid.'


def _dependencies(context, config):
    packages, missing = [], []
    for name in ('httpx', 'pydantic', 'requests'):
        try:
            packages.append(f'{name}={metadata.version(name)}')
        except metadata.PackageNotFoundError:
            missing.append(name)
    if missing:
        return 'fail', 'Missing core package metadata: ' + ', '.join(missing)
    return 'pass', ', '.join(packages) + '. Package metadata only; imports and optional media runtimes were not probed.'


def run_checks(check_ids, context, config, cancel):
    selected = list(dict.fromkeys(check_ids or CHECK_IDS))
    if len(selected) > 4 or any(identifier not in CHECK_IDS for identifier in selected):
        raise ValueError('Unsupported diagnostic check')
    from .jobs import CancelledJob
    runners = {'paths': _paths, 'cache': _cache, 'configuration': _configuration, 'dependencies': _dependencies}
    rows = []
    for identifier in selected:
        if cancel.is_set():
            raise CancelledJob()
        try:
            status, message = runners[identifier](context, config)
        except (OSError, ValueError, RuntimeError):
            status, message = 'unknown', 'The selected metadata could not be safely inspected.'
        rows.append({'id': identifier, 'status': status, 'message': message})
    return rows
