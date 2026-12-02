"""Re-export an existing cache into a fresh directory through the established export flow."""
from datetime import datetime
from io import StringIO
from pathlib import Path
from types import SimpleNamespace
import uuid

from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from .cache_editing import cache_path, cache_revision, read_snapshot, resolve_output_path
from .cache_review import execution_locations, source_matches_cache_project
from .jobs import CancelledJob, CommittedResult
from .review import load_configuration
from .task_records import saved_records


class SourceCacheMismatch(ValueError):
    pass


def _check_source(root, source, variant):
    path = cache_path(root, variant)
    if not source.exists() or not path.is_file():
        raise FileNotFoundError("The original input or selected cache is missing")
    if path.is_symlink():
        raise SourceCacheMismatch()
    project, revision = read_snapshot(root, variant)
    if not source_matches_cache_project(project, source):
        raise SourceCacheMismatch()

    recorded = None
    for input_path, output_path in execution_locations(saved_records(), completed_only=True):
        if resolve_output_path(output_path) == root:
            recorded = Path(input_path).expanduser().resolve()
    if recorded is not None and recorded != source:
        raise SourceCacheMismatch()
    return revision


@profiles.config_transaction()
def preview(payload):
    from ModuleFolders.UserInterface.ConfigExperience import calculate_output_path
    config = load_configuration(payload.profile, payload.rules_profile)
    output = payload.output_path or calculate_output_path(config, payload.input_path)
    root = resolve_output_path(output)
    source = Path(payload.input_path).expanduser().resolve()
    candidates = {variant: cache_path(root, variant) for variant in ("main", "proofread")}
    variants = [variant for variant, path in candidates.items() if path.is_file() and not path.is_symlink()]
    selected_file = next((variant for variant, path in candidates.items() if path.name == Path(output).name), None)
    variant = payload.cache_variant or selected_file or next(iter(variants), "main")
    revision = _check_source(root, source, variant)
    destination = root / "exports" / f"export-{datetime.now():%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:6]}"
    return {"output_path": str(root), "destination_path": str(destination), "cache_variant": variant,
            "cache_revision": revision, "config_revision": profiles.config_revision(config),
            "available_variants": variants}


@profiles.config_transaction()
def prepare(payload):
    config = load_configuration(payload.profile, payload.rules_profile)
    if profiles.config_revision(config) != payload.expected_config_revision:
        raise profiles.ConfigConflictError()
    root = Path(payload.output_path).expanduser().resolve()
    destination = Path(payload.destination_path).expanduser().resolve()
    if destination.parent != root / "exports" or not destination.name.startswith("export-") or destination.exists():
        raise ValueError("Re-export requires a fresh directory inside the project's exports folder")
    source = Path(payload.input_path).expanduser().resolve()
    if _check_source(root, source, payload.cache_variant) != payload.expected_cache_revision:
        raise profiles.ConfigConflictError()
    return config, str(root), str(source), str(destination)


def run(payload, prepared, cancel):
    from rich.console import Console
    from ModuleFolders.Infrastructure.Cache.CacheManager import CacheManager
    from ModuleFolders.Infrastructure.Cache.CachePersistence import cache_write_transaction
    from ModuleFolders.Infrastructure.TaskConfig.TaskConfig import TaskConfig
    from ModuleFolders.Domain.FileOutputer.FileOutputer import FileOutputer
    from ModuleFolders.UserInterface.ExportFlow import ExportFlow
    from .review import _Messages
    config, root, source, destination = prepared
    if cancel.is_set():
        raise CancelledJob()
    host = SimpleNamespace(config=config, cache_manager=CacheManager(subscribe_events=False),
                           task_executor=SimpleNamespace(config=TaskConfig()), file_outputer=FileOutputer(), i18n=_Messages())
    path = cache_path(root, payload.cache_variant)
    # Keep the confirmed cache version stable while the writer consumes it.
    with cache_write_transaction(path):
        if cache_revision(root, payload.cache_variant) != payload.expected_cache_revision:
            raise profiles.ConfigConflictError()
        if cancel.is_set():
            raise CancelledJob()
        status = ExportFlow(host, output_console=Console(file=StringIO(), color_system=None)).run_export_only(str(path), non_interactive=True, strict_export=payload.strict_export,
            export_format=payload.export_format, destination_path=destination, source_path=source)
    if status != 0:
        raise RuntimeError("Re-export failed")
    output = Path(destination)
    files = sorted(path.relative_to(output).as_posix() for path in output.rglob("*")
                   if path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(output))
    if not files or payload.export_format and not any(Path(path).suffix.lower() == f".{payload.export_format}" for path in files):
        raise RuntimeError("The export did not produce files in the requested format")
    return CommittedResult({"output_path": destination, "files": files})


def download_file(result, relative_path):
    if relative_path not in result.get("files", []):
        raise FileNotFoundError(relative_path)
    root = Path(result["output_path"])
    candidate = root / relative_path
    path = candidate.resolve()
    if root.is_symlink() or candidate.is_symlink() or not path.is_relative_to(root) or not path.is_file():
        raise FileNotFoundError(relative_path)
    return path
