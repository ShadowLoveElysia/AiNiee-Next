"""Bind an explicit batch output directory to its approved sources and rule snapshots."""
from __future__ import annotations

import copy
import json
from pathlib import Path

from ModuleFolders.Infrastructure.SensitiveData import sanitize_sensitive_data

MANIFEST_NAME = ".ainiee-batch.json"


def load_batch_manifest(root: Path) -> dict:
    from .preflight import validate_approval_integrity

    return validate_approval_integrity(json.loads((root / MANIFEST_NAME).read_text(encoding="utf-8-sig")))


def _resume_content(snapshots: dict) -> dict:
    result = copy.deepcopy(snapshots)
    if not isinstance(result, dict):
        raise ValueError("Invalid batch phase snapshots")
    for snapshot in result.values():
        if not isinstance(snapshot, dict) or not isinstance(snapshot.get("values"), dict):
            raise ValueError("Invalid batch phase snapshot")
        # Request capacity may change on resume; source-processing settings stay frozen.
        snapshot.pop("fingerprint", None)
        snapshot["values"].pop("user_thread_counts", None)
    return result


def write_batch_manifest(approved: dict) -> None:
    from ModuleFolders.Infrastructure.TaskConfig.ConfigProfileService import atomic_write_json
    from .preflight import validate_approval_integrity

    declaration = validate_approval_integrity(approved)
    roots = {Path(book["output_path"]).parent.resolve() for book in declaration["books"]}
    if len(roots) != 1:
        raise ValueError("Batch outputs must share one isolated batch directory")
    root = roots.pop()
    root.mkdir(parents=True, exist_ok=True)
    atomic_write_json(str(root / MANIFEST_NAME), sanitize_sensitive_data(declaration))


def resume_declaration(books: list[dict]) -> dict:
    from .preflight import BatchPreflightError

    roots = {Path(book["output_path"]).parent.resolve() for book in books}
    if len(roots) != 1:
        raise BatchPreflightError("batch_resume_unavailable", "Resume requires the existing batch output directory")
    root = roots.pop()
    try:
        declaration = load_batch_manifest(root)
        old = {book["child_id"]: book for book in declaration["books"]}
        if set(old) != {book["child_id"] for book in books}:
            raise ValueError("The input list no longer matches this batch")
        for book in books:
            previous = old[book["child_id"]]
            if (Path(previous["output_path"]).resolve() != Path(book["output_path"]).resolve()
                    or previous["source_fingerprint"] != book["source_fingerprint"]
                    or (previous.get("volume") or None) != (book.get("volume") or None)
                    or ("phase_source_settings" in previous and previous["phase_source_settings"] != book.get("phase_source_settings"))
                    or _resume_content(previous["phase_snapshots"]) != _resume_content(book["phase_snapshots"])):
                raise ValueError("A source or rule snapshot changed")
        if not any((Path(book["output_path"]) / "cache" / "AinieeCacheData.json").is_file() for book in books):
            raise ValueError("No saved book cache is available")
        return copy.deepcopy(declaration)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise BatchPreflightError("batch_resume_unavailable",
            "Use --resume with the existing batch-<id> output directory; inputs and effective rule snapshots must still match") from exc
