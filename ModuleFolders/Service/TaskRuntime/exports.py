"""Re-export an existing cache into a fresh directory through the established export flow."""
from datetime import datetime
from io import StringIO
from pathlib import Path
from types import SimpleNamespace
import uuid

from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from .cache_editing import cache_path, cache_revision
from .jobs import CancelledJob, CommittedResult
from .review import load_configuration


@profiles.config_transaction()
def preview(payload):
    from ModuleFolders.UserInterface.ConfigExperience import calculate_output_path
    config = load_configuration(payload.profile, payload.rules_profile)
    output = payload.output_path or calculate_output_path(config, payload.input_path)
    root = Path(output).expanduser().resolve()
    cache = cache_path(root, payload.cache_variant)
    if not cache.is_file():
        raise FileNotFoundError("Select the output directory containing this project's cache")
    destination = root / "exports" / f"export-{datetime.now():%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:6]}"
    return {"output_path": str(root), "destination_path": str(destination), "cache_variant": payload.cache_variant,
            "cache_revision": cache_revision(root, payload.cache_variant), "config_revision": profiles.config_revision(config)}


@profiles.config_transaction()
def prepare(payload):
    config = load_configuration(payload.profile, payload.rules_profile)
    if profiles.config_revision(config) != payload.expected_config_revision:
        raise profiles.ConfigConflictError()
    root = Path(payload.output_path).expanduser().resolve()
    if cache_revision(root, payload.cache_variant) != payload.expected_cache_revision:
        raise profiles.ConfigConflictError()
    destination = Path(payload.destination_path).expanduser().resolve()
    if destination.parent != root / "exports" or not destination.name.startswith("export-") or destination.exists():
        raise ValueError("Re-export requires a fresh directory inside the project's exports folder")
    source = Path(payload.input_path).expanduser().resolve()
    if not source.exists():
        raise FileNotFoundError("Original input is missing")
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
    return CommittedResult({"output_path": destination})
