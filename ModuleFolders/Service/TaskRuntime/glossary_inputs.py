"""Bounded source metadata discovery using the existing file browser and series-volume parsers."""
from pathlib import Path

from ModuleFolders.Infrastructure.Automation.WatchManager import natural_sort_key, parse_series_volume
from ModuleFolders.Domain.FileOutputer.EbookNaming import identify_ebook


def predict_volume(name):
    parsed = parse_series_volume(name)
    volume = parsed.get("volume")
    if volume is None:
        identified = identify_ebook(name).volume
        if identified and identified.isdigit():
            volume = int(identified)
    return volume


def discover(files, list_directory, project_root, limit=100):
    result = {}
    visited = set()
    inspected = 0

    def add(path, name):
        resolved = Path(path).resolve(strict=True)
        result[str(resolved)] = {"path": str(resolved), "name": name, "size": resolved.stat().st_size,
                                 "predicted_volume": predict_volume(name)}
        if len(result) > limit:
            raise ValueError("Import at most 100 files per batch")

    for requested in files:
        first = list_directory(requested.path, project_root=project_root, limit=500)
        if first["selected_path"]:
            add(first["selected_path"], requested.name or Path(first["selected_path"]).name)
            continue
        pending = [(first["path"], first)]
        while pending:
            directory, listing = pending.pop()
            if directory in visited:
                continue
            visited.add(directory)
            if len(visited) > 2000:
                raise ValueError("The source directory contains too many folders")
            while True:
                if listing["truncated"]:
                    raise ValueError("The source directory is too large to import safely")
                for item in listing["entries"]:
                    inspected += 1
                    if inspected > 10000:
                        raise ValueError("The source directory contains too many entries")
                    if item["kind"] == "file":
                        add(item["path"], item["name"])
                    else:
                        pending.append((item["path"], list_directory(item["path"], project_root=project_root, limit=500)))
                if listing["next_offset"] is None:
                    break
                listing = list_directory(directory, project_root=project_root, offset=listing["next_offset"], limit=500)
    return sorted(result.values(), key=lambda item: natural_sort_key(item["name"]))
