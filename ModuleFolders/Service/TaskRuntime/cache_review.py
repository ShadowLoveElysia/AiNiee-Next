"""Editor and legacy proofread use cases reusing cache and report services."""
from collections import Counter
from dataclasses import asdict
from pathlib import Path
import os
import re
import tempfile
import uuid
from msgspec import DecodeError

from ModuleFolders.Infrastructure.Cache.CacheManager import CacheManager
from ModuleFolders.Infrastructure.Cache.CacheItem import TranslationStatus
from ModuleFolders.Infrastructure.Cache.CachePersistence import cache_write_transaction
from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from ModuleFolders.Service.Proofreader.ProofreadReport import (
    ProofreadReport, ProofreadReportItem, apply_report_correction, correction_target_field,
)
from ModuleFolders.Service.Proofreader.ProofreadSuggestion import find_cache_item, is_manually_edited_item, mark_manually_edited
from .cache_editing import read_snapshot, cache_path, cache_revision, resolve_output_path
from .jobs import CancelledJob


def statistics(output_path, cache_variant="main"):
    project, revision = read_snapshot(output_path, cache_variant)
    cache = CacheManager(subscribe_events=False)
    cache.load_from_project(project)
    return {
        "project_id": project.project_id, "project_name": project.project_name,
        "revision": revision, "total_items": cache.get_item_count(),
        "status_counts": dict(Counter(str(item.translation_status) for item in project.items_iter())),
        "hierarchy": cache.get_file_hierarchy(), "cache_variant": cache_variant,
    }


def item_record(project, revision, path, item, cache_variant="main"):
    return {
        "project_id": project.project_id, "revision": revision, "file_path": path,
        "text_index": item.text_index, "source_text": item.source_text,
        "translated_text": item.translated_text or "", "polished_text": item.polished_text or "",
        "translation_status": item.translation_status, "cache_variant": cache_variant,
        "manually_edited": is_manually_edited_item(item),
    }


def read_item(output_path, file_path, text_index, cache_variant="main"):
    project, revision = read_snapshot(output_path, cache_variant)
    item = find_cache_item(project, file_path, text_index)
    if item is None:
        raise KeyError("Cache item not found")
    return item_record(project, revision, file_path, item, cache_variant)


def search(output_path, query, scope, regex, flagged, offset, limit, cache_variant="main"):
    if regex:
        re.compile(query)
    project, revision = read_snapshot(output_path, cache_variant)
    cache = CacheManager(subscribe_events=False)
    cache.load_from_project(project)
    results = cache.search_items(query, scope, regex, flagged)
    return {"items": [item_record(project, revision, path, item, cache_variant) for path, _, item in results[offset:offset + limit]],
            "total": len(results), "offset": offset, "limit": limit}


def list_items(output_path, file_path, offset, limit, cache_variant="main"):
    project, revision = read_snapshot(output_path, cache_variant)
    selected = [(path, item) for path, file in project.files.items() if file_path is None or path == file_path
                for item in file.items]
    return {"items": [item_record(project, revision, path, item, cache_variant) for path, item in selected[offset:offset + limit]],
            "total": len(selected), "offset": offset, "limit": limit}


def list_variants(output_path):
    rows = []
    for variant in ("main", "proofread"):
        path = cache_path(output_path, variant)
        if not path.is_file() or path.is_symlink():
            continue
        rows.append({"variant": variant, "path": str(path), "revision": cache_revision(output_path, variant), "size": path.stat().st_size})
    return {"variants": rows}


def _location_key(path):
    return os.path.normcase(str(Path(path).expanduser().resolve()))


def source_matches_cache_project(project, source_path):
    """Verify the cache's file identities without parsing or translating source text."""
    source = Path(source_path).expanduser().resolve()
    paths = [Path(str(path).replace("\\", "/")) for path in project.files]
    if not paths or any(path.is_absolute() or path.drive or ".." in path.parts for path in paths):
        return False
    if source.is_dir():
        return all((source / path).resolve().is_relative_to(source) and (source / path).is_file() for path in paths)
    return len(paths) == 1 and os.path.normcase(str(paths[0])) == os.path.normcase(source.name)


def execution_locations(records, *, completed_only=False):
    for record in records:
        pending = [record]
        while pending:
            current = pending.pop(0)
            if not isinstance(current, dict):
                continue
            if (current.get("input_path") and current.get("output_path")
                    and (not completed_only or current.get("status") in {"completed", "succeeded", "success"})):
                yield str(current["input_path"]), str(current["output_path"])
            pending.extend(current.get("books") or [])
            stages = current.get("stages")
            if isinstance(stages, dict):
                pending.extend(stages.values())
            snapshot = current.get("batch_snapshot")
            if isinstance(snapshot, dict):
                pending.extend(snapshot.get("books") or [])


def _cache_location_candidates(payload, configurations, records):
    from ModuleFolders.UserInterface.ConfigExperience import calculate_output_path

    selected = resolve_output_path(payload.input_path)
    selected_cache = any(cache_path(selected, variant).is_file() for variant in ("main", "proofread"))
    locations = list(execution_locations(records))
    sources = {} if selected_cache else {_location_key(payload.input_path): str(Path(payload.input_path).expanduser().resolve())}
    latest = {}
    for source, output in locations:
        latest[_location_key(resolve_output_path(output))] = _location_key(source)
        if selected_cache and _location_key(resolve_output_path(output)) == _location_key(selected):
            sources[_location_key(source)] = str(Path(source).expanduser().resolve())
    if selected_cache:
        for config in configurations:
            paths = [config.get("label_input_path")]
            paths.extend(item.get("path") if isinstance(item, dict) else item for item in config.get("recent_projects", []))
            for path in paths:
                if path and _location_key(path) != _location_key(selected):
                    sources[_location_key(path)] = str(Path(path).expanduser().resolve())
    candidates = {}

    def add(output, source=None, evidence=None, confirmed=False):
        if not output:
            return
        root = resolve_output_path(str(output))
        key = _location_key(root)
        if selected_cache and key != _location_key(selected):
            return
        candidate = candidates.setdefault(key, {"path": root, "sources": {}})
        if source and (latest.get(key) in (None, _location_key(source))):
            identity = _location_key(source)
            previous = candidate["sources"].get(identity)
            if previous is None or confirmed and not previous["confirmed"]:
                candidate["sources"][identity] = {"evidence": evidence, "confirmed": confirmed}

    add(payload.output_path)
    if selected_cache:
        add(selected)
    for source, output in reversed(locations):
        if _location_key(source) in sources:
            add(output, source, "task_record", True)
    for source in sources.values():
        automatic = calculate_output_path({"auto_set_output_path": True}, source)
        for config in configurations:
            output = calculate_output_path(config, source)
            add(output, source, "profile_output", _location_key(output) == _location_key(automatic))
        add(automatic, source, "profile_output", True)
    return list(candidates.values())[:32], sources


@profiles.config_transaction()
def resolve_cache(payload):
    """Resolve only recorded or deterministic outputs, rejecting unbound and ambiguous caches."""
    from .review import load_configuration
    from .task_records import saved_records

    records = saved_records()
    configurations = []
    requested = [(payload.profile, payload.rules_profile), (None, None)]
    for profile, rules in requested:
        try:
            config = load_configuration(profile, rules)
        except FileNotFoundError:
            continue
        if config not in configurations:
            configurations.append(config)
    source_key = _location_key(payload.input_path)
    current = configurations[-1] if configurations else {}
    bound_profiles = [(item.get("profile"), item.get("rules_profile"))
                      for item in current.get("recent_projects", []) if isinstance(item, dict)
                      and item.get("path") and _location_key(item["path"]) == source_key]
    for profile, rules in bound_profiles[:10]:
        if (profile, rules) in requested:
            continue
        requested.append((profile, rules))
        try:
            config = load_configuration(profile, rules)
        except (FileNotFoundError, ValueError):
            continue
        if config not in configurations:
            configurations.append(config)
    candidates, sources = _cache_location_candidates(payload, configurations, records)
    matches, issues = [], []
    for candidate in candidates:
        root = candidate["path"]
        groups = {}
        for variant in ("main", "proofread"):
            path = cache_path(root, variant)
            if not path.is_file() or path.is_symlink():
                continue
            try:
                project, revision = read_snapshot(root, variant)
            except (OSError, ValueError, TypeError, KeyError, DecodeError, StopIteration):
                issues.append({"project_path": str(root), "cache_variant": variant, "reason": "unreadable_cache"})
                continue
            for source, evidence in candidate["sources"].items():
                if not source_matches_cache_project(project, sources[source]):
                    continue
                key = (source, project.project_id or revision)
                group = groups.setdefault(key, {"project_path": str(root), "input_path": sources[source],
                    "project_id": project.project_id, "project_name": project.project_name,
                    "variants": [], "evidence": evidence["evidence"], "requires_confirmation": not evidence["confirmed"]})
                group["variants"].append(variant)
        for group in groups.values():
            group["cache_variant"] = payload.cache_variant if payload.cache_variant in group["variants"] else group["variants"][0]
            matches.append(group)
    status = "resolved" if len(matches) == 1 and not matches[0]["requires_confirmation"] else "ambiguous" if matches else "missing"
    selected = matches[0] if status == "resolved" else {}
    return {"status": status, "project_path": selected.get("project_path"), "input_path": selected.get("input_path"),
            "cache_variant": selected.get("cache_variant"), "project_id": selected.get("project_id"),
            "candidates": matches, "issues": issues}


def discover_projects(roots):
    projects, errors, seen = [], [], set()
    for value in roots:
        root = Path(value).expanduser().resolve()
        try:
            if not root.is_dir():
                raise FileNotFoundError()
            candidates = [root] + [path for path in root.iterdir() if path.is_dir() and not path.is_symlink()]
            for path in candidates:
                key = str(path.resolve())
                if key in seen:
                    continue
                seen.add(key)
                variants = list_variants(path)["variants"]
                if variants:
                    projects.append({"project_path": key, "variants": variants})
        except OSError:
            errors.append({"path": str(root), "error": "Directory cannot be scanned"})
    return {"projects": projects, "errors": errors}


def apply_edits(cache, edits):
    selected = []
    identities = set()
    for edit in edits:
        identity = (edit.file_path, edit.text_index, edit.field)
        if identity in identities:
            raise ValueError("Duplicate item edit")
        identities.add(identity)
        item = find_cache_item(cache.project, edit.file_path, edit.text_index)
        if item is None:
            raise KeyError("Cache item not found")
        selected.append((edit, item))
    for edit, item in selected:
        if edit.text is not None:
            changed = getattr(item, edit.field) != edit.text
            cache.update_item_text(edit.file_path, edit.text_index, edit.field, edit.text)
            if edit.field != "source_text" and edit.text.strip() and edit.status is None:
                item.translation_status = TranslationStatus.USER_PROOFREAD
            if changed:
                mark_manually_edited(item, "web")
        if edit.status is not None:
            item.translation_status = edit.status
    return len(selected)


def replace_items(cache, request):
    pattern = re.compile(request.query) if request.regex else None
    selected = []
    for path, file in cache.project.files.items():
        if request.file_paths and path not in request.file_paths:
            continue
        for item in file.items:
            previous = getattr(item, request.field) or ""
            changed = pattern.sub(request.replacement, previous) if pattern else previous.replace(request.query, request.replacement)
            if previous != changed:
                if request.field == "source_text" and not changed.strip():
                    raise ValueError("Replacement cannot empty source text")
                selected.append((path, item.text_index, changed))
    if not request.preview:
        for path, index, text in selected:
            cache.update_item_text(path, index, request.field, text)
            item = find_cache_item(cache.project, path, index)
            mark_manually_edited(item, "web")
            if request.field != "source_text" and text.strip():
                item.translation_status = TranslationStatus.USER_PROOFREAD
    return len(selected)


def analyze_terms(request, config):
    from ModuleFolders.UserInterface.Editor.GlossaryHighlighter import GlossaryHighlighter
    glossary = request.glossary if request.glossary is not None else config.get("prompt_dictionary_data", [])
    if any(not isinstance(item.get(key, ""), str) for item in glossary for key in ("src", "dst")):
        raise ValueError("Glossary source and translation must be strings")
    highlighter = GlossaryHighlighter(glossary)
    return {
        "analysis": highlighter.analyze_text_terms(request.source_text, request.translation),
        "suggestions": highlighter.get_term_suggestions(request.prefix, request.limit),
    }


def report_path(output_path, filename):
    root = Path(output_path) / "proofread"
    if not filename or Path(filename).name != filename or "\\" in filename:
        raise ValueError("Invalid proofread report filename")
    candidate = root / filename
    if candidate.suffix != ".json" or "_ai_proofread_" not in candidate.name:
        raise ValueError("Not a legacy proofread report")
    if root.is_symlink() or candidate.is_symlink() or candidate.resolve().parent != root.resolve():
        raise ValueError("Report must be inside the project's proofread directory")
    if not candidate.is_file():
        raise FileNotFoundError("Proofread report not found")
    return candidate


def list_reports(output_path):
    result = []
    for name in ProofreadReport.list_reports(output_path):
        try:
            path = report_path(output_path, Path(name).name)
            result.append({"name": path.name, "size": path.stat().st_size})
        except (ValueError, FileNotFoundError):
            continue
    return {"reports": result}


def check_project(output_path, request, config, cancelled):
    from ModuleFolders.Service.Proofreader import RuleBasedChecker

    project, revision = read_snapshot(output_path, request.cache_variant)
    checker = RuleBasedChecker()
    rows, report_rows = [], {}
    for path, file in project.files.items():
        for item in file.items:
            if item.translation_status not in {TranslationStatus.TRANSLATED, TranslationStatus.POLISHED}:
                continue
            field = "polished_text" if item.translation_status == TranslationStatus.POLISHED and item.polished_text else "translated_text"
            target = getattr(item, field)
            if not item.source_text or not target:
                continue
            row = {"index": len(rows), "source": item.source_text, "translation": target,
                   "file_path": path, "text_index": item.text_index, "target_field": field}
            rows.append(row)
            issues = checker.check(item.source_text, target)
            if issues:
                report_rows[row["index"]] = _report_item(row, revision, rules=issues)
            if cancelled.is_set():
                raise CancelledJob()
    if request.mode == "rules_and_ai":
        _check_ai(rows, report_rows, request, config, revision, cancelled)
    if cancelled.is_set():
        raise CancelledJob()
    report = ProofreadReport(source_file=f"{project.project_id}-{uuid.uuid4().hex[:12]}", model=str(config.get("model", "")))
    for index in sorted(report_rows):
        report.add_item(report_rows[index])
    report.finalize(sum(len(file.items) for file in project.files.values()), len(rows))
    if (Path(output_path) / "proofread").is_symlink():
        raise ValueError("Proofread directory cannot be a symbolic link")
    path = report.save(output_path)
    from .jobs import CommittedResult
    return CommittedResult({"report_file": Path(path).name, "project_id": project.project_id,
                            "revision": revision, "cache_variant": request.cache_variant, "report": report.to_dict()})


def _report_item(row, revision, *, rules=()):
    return ProofreadReportItem(
        index=row["index"], source_text=row["source"], translated_text=row["translation"],
        ai_check={"file_path": row["file_path"], "text_index": row["text_index"],
                  "target_field": row["target_field"], "cache_revision": revision},
        rule_check={"has_issues": bool(rules), "issues": [asdict(issue) for issue in rules]},
    )


def _check_ai(rows, report_rows, request, config, revision, cancelled):
    from ModuleFolders.Base.Base import Base
    from ModuleFolders.Infrastructure.TaskConfig.TaskConfig import TaskConfig
    from ModuleFolders.Infrastructure.TaskConfig.TaskType import TaskType
    from ModuleFolders.Infrastructure.RequestLimiter.RequestLimiter import RequestLimiter
    from ModuleFolders.Service.Proofreader.ProofreaderTask import ProofreaderTask

    task_config = TaskConfig()
    task_config.load_config_from_dict(config)
    task_config.prepare_for_translation(TaskType.TRANSLATION)
    limiter = RequestLimiter()
    limiter.set_limit(config.get("tpm_limit", 100000), config.get("rpm_limit", 60))
    with Base.independent_request_scope(cancelled):
        for start in range(0, len(rows), request.batch_size):
            if cancelled.is_set():
                raise CancelledJob()
            chunk = rows[start:start + request.batch_size]
            task = ProofreaderTask(task_config, limiter)
            task.set_items(chunk)
            task.set_previous_items(rows[max(0, start - request.context_lines):start])
            task.prepare()
            result = task.run()
            if cancelled.is_set():
                raise CancelledJob()
            if not result or result.get("skip", True):
                raise RuntimeError("AI proofread request did not complete")
            for row in chunk:
                index = row["index"]
                issues = result.get("issues", {}).get(index, [])
                corrected = result.get("corrections", {}).get(index, "")
                if not issues and not corrected:
                    continue
                entry = report_rows.setdefault(index, _report_item(row, revision))
                entry.ai_check.update(has_issues=bool(issues), issues=issues, corrected_translation=corrected)


def apply_legacy_report(cache, output_path, request):
    import msgspec

    report = ProofreadReport.load(report_path(output_path, request.report_file))
    applied, conflicts = 0, []
    for entry in report.items:
        correction = entry.ai_check.get("corrected_translation")
        issues = entry.ai_check.get("issues", [])
        if not correction or not any(issue.get("severity", "low") in request.severities for issue in issues):
            continue
        path = entry.ai_check.get("file_path")
        index = entry.ai_check.get("text_index", entry.index)
        matches = [(name, item) for name, file in cache.project.files.items() for item in file.items
                   if (path is None or name == path) and item.text_index == index
                   and item.source_text == entry.source_text]
        if len(matches) != 1:
            conflicts.append({"index": entry.index, "reason": "Cache item is missing or ambiguous"})
            continue
        _, item = matches[0]
        field = correction_target_field(entry, item)
        if getattr(item, field) != entry.translated_text:
            conflicts.append({"index": entry.index, "reason": "Translation changed since the report"})
            continue
        apply_report_correction(entry, item, correction)
        applied += 1
    destination = Path(output_path) / "cache/AinieeCacheData_proofread.json"
    with cache_write_transaction(destination):
        if destination.exists() and not request.overwrite:
            raise FileExistsError("Proofread cache exists; confirm overwrite explicitly")
        if destination.is_symlink():
            raise ValueError("Proofread cache cannot be a symbolic link")
        fd, staging = tempfile.mkstemp(prefix=".proofread-", dir=destination.parent)
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(msgspec.json.encode(cache.project))
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(staging, destination)
        finally:
            Path(staging).unlink(missing_ok=True)
    return {"changed": applied, "output_path": str(destination), "conflicts": conflicts}
