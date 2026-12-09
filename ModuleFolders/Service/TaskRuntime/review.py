"""Noninteractive adapters for the TUI's glossary and prompt services."""
from copy import deepcopy
from functools import partial
from hashlib import sha256
from pathlib import Path, PureWindowsPath
import json
import os
import re
import stat

from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from ModuleFolders.Service.TaskRuntime.jobs import CancelledJob, JobConflict, JobFailure

PROJECT_ROOT = Path(__file__).resolve().parents[3]
MAX_RULE_IMPORT_BYTES = 20_000_000


class RulesImportTooLarge(ValueError):
    pass


class _QuietConsole:
    def print(self, *args, **kwargs):
        return None


class _Messages(dict):
    lang = "zh_CN"


class ReviewHost:
    def __init__(self, config):
        self.config = deepcopy(config)
        self.i18n = _Messages()
        self.PROJECT_ROOT = str(PROJECT_ROOT)
        self._reader = None

    @property
    def file_reader(self):
        if self._reader is None:
            from ModuleFolders.Domain.FileReader.FileReader import FileReader
            self._reader = FileReader()
        return self._reader

    def save_config(self):
        raise RuntimeError("Persist through the review configuration transaction")


def load_configuration(profile=None, rules_profile=None):
    for name, root, allow_none in ((profile, profiles.PROFILES_PATH, False), (rules_profile, profiles.RULES_PROFILES_PATH, True)):
        if name is not None:
            path, _ = profiles.resolve_profile_path(root, name, allow_none=allow_none)
            if path and not Path(path).is_file():
                raise FileNotFoundError("Selected profile does not exist")
    return profiles.load_effective_config(
        active_profile_name=profile, active_rules_profile_name=rules_profile, create_missing=False,
    )


def analyzer_for(config, cancel=None, progress=None):
    from ModuleFolders.Service.GlossaryAnalysis.GlossaryAnalyzer import GlossaryAnalyzer
    return GlossaryAnalyzer(ReviewHost(config), output_console=_QuietConsole(), cancel_event=cancel,
                            write_diagnostics=False, progress=progress)


def resolve_prompt(filename, category):
    root = (PROJECT_ROOT / "Resource/Prompt" / category).resolve()
    path = (root / filename).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise ValueError("Prompt must name an existing file in its prompt category")
    return path


def _raise_glossary_source_failure(analyzer):
    cause = getattr(analyzer, 'last_failure_exception', None)
    message = (
        "Glossary extraction could not parse the selected source file. Check its format and inspect the safe diagnostic report."
        if cause is not None else
        "No readable source text was found. Check that the selected file is not empty and contains text in a supported format."
    )
    raise JobFailure('GLOSSARY_SOURCE_UNREADABLE', message, include_evidence=cause is not None) from cause


def scan_glossary(payload):
    analyzer = analyzer_for(load_configuration(payload.profile, payload.rules_profile))
    scan = analyzer.prepare_analysis_scan(payload.input_path, payload.analysis_percent, payload.analysis_lines)
    if scan is None:
        _raise_glossary_source_failure(analyzer)
    return {key: scan[key] for key in ("input_path", "total_lines", "lines_to_analyze", "estimated_tokens", "language_profile")}


def frequency(payload):
    analyzer = analyzer_for(load_configuration(payload.profile, payload.rules_profile))
    scan = analyzer.prepare_analysis_scan(payload.input_path)
    if scan is None:
        _raise_glossary_source_failure(analyzer)
    terms = [term.model_dump() for term in payload.terms]
    result = analyzer._calculate_term_frequency(terms, scan["selected_text"])
    return {key: value for key, value in result.items() if value["count"] >= payload.min_frequency}


def analyze_glossary(payload, config, cancel, report=None):
    from ModuleFolders.Base.Base import Base
    from ModuleFolders.Infrastructure.TaskConfig.TaskConfig import PlatformConfigurationError

    def progress(value):
        if cancel.is_set():
            raise CancelledJob()
        if report is not None:
            report(value)
        if cancel.is_set():
            raise CancelledJob()

    analyzer = analyzer_for(config, cancel, progress=progress)
    prompt = resolve_prompt(payload.prompt_file, "System") if payload.prompt_file else None
    if prompt is None and config.get("glossary_analysis_prompt_file"):
        prompt = resolve_prompt(config["glossary_analysis_prompt_file"], "System")
    from .extraction_review import rules_revision
    revision = config.get("_analysis_rules_revision") or rules_revision(config["active_rules_profile"])
    results = []
    sources = payload.inputs
    if payload.new or payload.replace:
        if any(source.source_volume is None for source in sources):
            raise ValueError("Mark every input's volume before starting incremental analysis")
        sources = sorted(sources, key=lambda source: source.source_volume)
    with Base.independent_request_scope(cancel):
        for source in sources:
            if cancel.is_set():
                raise CancelledJob()
            try:
                result = analyzer.execute_analysis(
                    source.input_path, payload.analysis_percent, payload.analysis_lines,
                    payload.temp_platform_config, analysis_mode=payload.analysis_mode,
                    prompt_file=str(prompt) if prompt else None,
                    translate_during_analysis=payload.translate_during_analysis,
                    new=payload.new, replace=payload.replace, source_label=source.source_label,
                    source_volume=source.source_volume,
                    incremental_split_target_tokens=payload.incremental_split_target_tokens,
                    legacy_mode=payload.legacy_mode,
                )
            except PlatformConfigurationError as exc:
                if exc.reason == 'unassigned':
                    raise JobFailure('GLOSSARY_API_NOT_SELECTED',
                        'Glossary extraction uses the translation API selection. Open API Settings, choose the configured preset, then select Use for > Translate.') from exc
                raise JobFailure('GLOSSARY_API_UNAVAILABLE',
                    'The translation API selected for glossary extraction is unavailable. Open API Settings, choose an existing configured preset, then select Use for > Translate.') from exc
            if cancel.is_set():
                raise CancelledJob()
            if result is None:
                messages = {
                    'GLOSSARY_SOURCE_UNREADABLE': 'Glossary extraction could not read any source text. Check that the selected file exists, is readable, and uses a supported format.',
                    'GLOSSARY_REQUEST_FAILED': 'The glossary extraction model request failed or returned an empty response. Check the translation API selection and model settings, then retry.',
                    'GLOSSARY_NO_RESULTS': 'The model returned no usable glossary terms or structured rules. Try a different analysis prompt or a source containing relevant terms.',
                }
                code = getattr(analyzer, 'last_failure_code', '')
                if code not in messages:
                    code = 'GLOSSARY_NO_RESULTS'
                if code == 'GLOSSARY_SOURCE_UNREADABLE':
                    _raise_glossary_source_failure(analyzer)
                raise JobFailure(code, messages[code])
            filtered = {key: value for key, value in result["term_freq"].items() if value["count"] >= payload.min_frequency}
            structured = analyzer._build_structured_rules_config(filtered, result["structured_analysis"])
            for item in structured["prompt_dictionary_data"]:
                metadata = filtered.get(item["src"], {})
                for key in ("type", "category", "count"):
                    if key in metadata:
                        item[key] = deepcopy(metadata[key])
            options = result["incremental_options"]
            analyzer._annotate_text_history_legacy(structured, options, result["legacy_mode"])
            if options["enabled"]:
                analyzer._annotate_structured_rules_source(structured, options)
            results.append({
                "input_path": source.input_path, "term_frequency": filtered,
                "rules": structured, "incremental_options": options,
                "legacy_mode": result["legacy_mode"],
                "legacy_mapping": analyzer.summarize_legacy_mapping_result(structured),
                "completed_batches": result.get("completed_batches", 0),
                "failed_batches": result.get("failed_batches", 0),
            })
            analyzer._merge_structured_rules_into_config(structured, merge_options=options)
    analyzer._report_progress('finalizing')
    extracted = analyzer_for({**config, **profiles.default_rules_payload()})
    for result in results:
        extracted._merge_structured_rules_into_config(result["rules"], merge_options=result["incremental_options"])
    draft = rules_payload(extracted.config)
    # Untranslated examples belong in the review draft; the committed rule validator still requires translations.
    examples = {(item.get("src"), item.get("dst")) for item in draft["translation_example_data"]}
    for result in results:
        for item in result["rules"].get("translation_example_data", []):
            key = (item.get("src"), item.get("dst"))
            if key not in examples:
                draft["translation_example_data"].append(deepcopy(item))
                examples.add(key)
    from .timeline import build_rules_timeline
    projection = build_rules_timeline(draft)
    for key in ("prompt_dictionary_data", "characterization_data"):
        draft[key] = [{**item, **projection["entries"][key][index]["latest"]} for index, item in enumerate(draft[key])]
    return {"volumes": results, "merged_rules": rules_payload(analyzer.config), "extracted_rules": rules_payload(extracted.config),
            "review_rules": draft, "prompt_file": (prompt or Path(analyzer._resolve_prompt_file())).name,
            "rules_profile": config["active_rules_profile"], "rules_revision": revision,
            "partial": any(result["failed_batches"] for result in results)}


def translate_terms(payload, config, cancel):
    from ModuleFolders.Base.Base import Base
    analyzer = analyzer_for(config, cancel)
    terms = {term.src: term.model_dump(exclude={"src"}) for term in payload.terms}
    with Base.independent_request_scope(cancel):
        if payload.mode == "batch":
            options = analyzer.collect_batch_translation_candidates(terms, payload.temp_platform_config)
        else:
            options = analyzer.collect_translation_candidates(terms, payload.temp_platform_config, payload.rounds, avoid=payload.avoid)
    if cancel.is_set():
        raise CancelledJob()
    return {"candidates": options, "missing": [src for src in terms if src not in {row["src"] for row in options}]}


def rules_payload(config):
    return {key: deepcopy(config.get(key, False if key.endswith("_switch") else [] if key.endswith(("_data", "_history")) else ""))
            for key in profiles.RULE_PROFILE_KEYS}


def _validate_rule_item(key, item, index):
    location = f"{key}[{index}]"
    text_fields = {
        "prompt_dictionary_data": ("src", "dst", "info", "type"),
        "exclusion_list_data": ("info", "regex"),
        "characterization_data": ("original_name", "translated_name", "additional_info"),
        "translation_example_data": ("src", "dst"),
        "pre_translation_data": ("src", "dst", "regex"),
        "post_translation_data": ("src", "dst", "regex"),
        "world_building_history": ("content",),
        "writing_style_history": ("content",),
    }
    for field in text_fields.get(key, ()):
        if field in item and item[field] is not None and not isinstance(item[field], str):
            raise ValueError(f"{location}.{field} must be text")
    if key in {"prompt_dictionary_data", "translation_example_data"} and not str(item.get("src") or "").strip():
        raise ValueError(f"{location}.src is required")
    if key == "translation_example_data" and not str(item.get("dst") or "").strip():
        raise ValueError(f"{location}.dst is required")
    if key == "characterization_data" and not any(str(item.get(field) or "").strip() for field in ("original_name", "translated_name")):
        raise ValueError(f"{location} requires an original or translated name")
    if key == "exclusion_list_data":
        markers = item.get("markers", "")
        if not isinstance(markers, str) and not (isinstance(markers, list) and all(isinstance(value, str) for value in markers)):
            raise ValueError(f"{location}.markers must be text or a text array")
        if not any(str(value).strip() for value in ([markers] if isinstance(markers, str) else markers)) and not item.get("regex"):
            raise ValueError(f"{location} requires markers or a regular expression")
    if key in {"pre_translation_data", "post_translation_data"} and not item.get("src") and not item.get("regex"):
        raise ValueError(f"{location} requires source text or a regular expression")
    if "history" in item and not (isinstance(item["history"], list) and all(isinstance(row, dict) for row in item["history"])):
        raise ValueError(f"{location}.history must be an object array")
    if key in {"exclusion_list_data", "pre_translation_data", "post_translation_data"} and item.get("regex"):
        try:
            re.compile(item["regex"])
        except re.error as exc:
            raise ValueError(f"{location}.regex is invalid") from exc


def validate_rules(rules, baseline=None, *, validate_entries=True):
    from ModuleFolders.Infrastructure.SensitiveData import contains_sensitive_data
    if not isinstance(rules, dict) or set(rules) - set(profiles.RULE_PROFILE_KEYS):
        raise ValueError("Expected a glossary array or structured rules object")
    if contains_sensitive_data(rules):
        raise ValueError("Rules cannot contain credential fields")
    for key, value in rules.items():
        if key.endswith("_switch"):
            valid = type(value) is bool
        elif key.endswith(("_data", "_history")):
            valid = isinstance(value, list) and all(isinstance(item, dict) for item in value)
        else:
            valid = isinstance(value, str)
        if not valid:
            raise ValueError(f"Invalid value type for {key}")
        if validate_entries and isinstance(value, list):
            existing = (baseline or {}).get(key, [])
            fingerprints = {json.dumps(item, sort_keys=True) for item in existing} if isinstance(existing, list) else set()
            for index, item in enumerate(value):
                if json.dumps(item, sort_keys=True) not in fingerprints:
                    _validate_rule_item(key, item, index)
    return rules


def _normalize_import_sections(value):
    aliases = {
        "glossary": ("prompt_dictionary_data", "terms"),
        "exclusion_list": ("exclusion_list_data", "exclusion_list_data"),
        "characterization": ("characterization_data", "characterization_data"),
        "world_building": ("world_building_content", "world_building_content"),
        "writing_style": ("writing_style_content", "writing_style_content"),
        "translation_examples": ("translation_example_data", "translation_example_data"),
    }
    if not isinstance(value, dict) or set(value) - set(profiles.RULE_PROFILE_KEYS) - set(aliases):
        raise ValueError("Expected a glossary array or structured rules object")
    analyzer = None
    result = {key: deepcopy(item) for key, item in value.items() if key in profiles.RULE_PROFILE_KEYS}
    for alias, (destination, parsed_key) in aliases.items():
        if alias not in value:
            continue
        if destination in result:
            raise ValueError(f"Specify either {alias} or {destination}, not both")
        if analyzer is None:
            analyzer = analyzer_for({})
        items = value[alias]
        if destination.endswith("_content"):
            result[destination] = analyzer._parse_single_glossary_payload({alias: items})[parsed_key]
            continue
        if alias == "exclusion_list" and isinstance(items, str):
            items = [{"markers": line.strip()} for line in items.splitlines() if line.strip()]
        if not isinstance(items, list) or not all(isinstance(item, dict) for item in items):
            raise ValueError(f"{alias} must be an object array")
        result[destination] = []
        for index, item in enumerate(items):
            normalized = analyzer._parse_single_glossary_payload({alias: [item]})[parsed_key]
            if len(normalized) != 1:
                raise ValueError(f"{alias}[{index}] has no usable source or marker")
            # The analyzer normalizes known fields; retain history and extension metadata.
            result[destination].append({**normalized[0], **deepcopy(item)})
    return result


def _read_rules_import(path):
    if "\x00" in path or path.replace("/", "\\").startswith(("\\\\", "\\??\\")):
        raise ValueError("Choose a local JSON file")
    candidate = Path(path).expanduser()
    if not candidate.is_absolute():
        candidate = PROJECT_ROOT / candidate
    if os.name == "nt" and PureWindowsPath(candidate).is_reserved():
        raise ValueError("Choose a local JSON file")
    if candidate.suffix.lower() != ".json":
        raise ValueError("Choose a JSON file")
    if any(part.is_symlink() or getattr(part, "is_junction", lambda: False)()
           for part in (candidate, *candidate.parents)):
        raise ValueError("Choose a JSON file without symbolic links or junctions")
    metadata = candidate.lstat()
    if not stat.S_ISREG(metadata.st_mode):
        raise ValueError("Choose a regular JSON file")
    if metadata.st_size > MAX_RULE_IMPORT_BYTES:
        raise RulesImportTooLarge("JSON file exceeds the 20 MB import limit")
    flags = os.O_RDONLY | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    descriptor = os.open(candidate, flags)
    try:
        opened = os.fstat(descriptor)
        if not stat.S_ISREG(opened.st_mode) or (opened.st_dev, opened.st_ino) != (metadata.st_dev, metadata.st_ino):
            raise ValueError("JSON file changed; select it again")
        if opened.st_size > MAX_RULE_IMPORT_BYTES:
            raise RulesImportTooLarge("JSON file exceeds the 20 MB import limit")
        with os.fdopen(descriptor, "rb", closefd=False) as reader:
            content = reader.read(MAX_RULE_IMPORT_BYTES + 1)
        if len(content) > MAX_RULE_IMPORT_BYTES:
            raise RulesImportTooLarge("JSON file exceeds the 20 MB import limit")
        try:
            return content.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ValueError("JSON file must use UTF-8 encoding") from exc
    finally:
        os.close(descriptor)


def parse_rules(payload):
    from ModuleFolders.Infrastructure.SensitiveData import contains_sensitive_data
    path = getattr(payload, "path", None)
    content = _read_rules_import(path) if path is not None else payload.content
    if payload.repair:
        try:
            import json_repair
        except ImportError as exc:
            raise RuntimeError("JSON repair dependency is unavailable") from exc
        value = json_repair.loads(content)
    else:
        value = json.loads(content)
    if contains_sensitive_data(value):
        raise ValueError("Rules cannot contain credential fields")
    if isinstance(value, list) and all(isinstance(item, dict) for item in value):
        value = {"prompt_dictionary_data": value}
    return validate_rules(_normalize_import_sections(value))


def _prepare_rules_import(payload):
    config = load_configuration(payload.profile, payload.rules_profile)
    if config["active_rules_profile"] == "None":
        raise ValueError("Select a writable rules profile before importing rules")
    if payload.expected_revision != profiles.config_revision(config):
        raise profiles.ConfigConflictError()
    rules = deepcopy(payload.rules)
    if payload.terms is not None:
        rules["prompt_dictionary_data"] = [term.model_dump() for term in payload.terms]
    validate_rules(rules, config)
    if any(isinstance(item, dict) and item not in config.get(key, [])
           and (item.get("_glossary_origin") == "mapped_from_legacy_translation" or item.get("_mapping_status") == "mapped")
           for key in ("prompt_dictionary_data", "characterization_data") for item in rules.get(key, [])):
        if not payload.legacy_mapping_confirmed:
            raise ValueError("Confirm review of legacy mapping before importing it")
    if payload.analysis_job_id:
        from .extraction_review import prepare_analysis_import
        return prepare_analysis_import(payload, config)
    analyzer = analyzer_for(config)
    if payload.mode == "replace":
        analyzer.config.update(deepcopy(rules))
        summary = {key: len(value) if isinstance(value, list) else int(bool(value)) for key, value in rules.items()}
    else:
        summary = analyzer._merge_structured_rules_into_config(rules, merge_options=payload.merge.model_dump())
        for key in ("pre_translation_data", "post_translation_data", *profiles.RULE_SWITCH_KEYS):
            if key in rules:
                analyzer.config[key] = deepcopy(rules[key])
    return config, analyzer.config, summary


@profiles.config_transaction()
def import_rules(payload):
    config, updated, summary = _prepare_rules_import(payload)
    changes = {key: deepcopy(updated[key]) for key in profiles.RULE_PROFILE_KEYS
               if key in updated and updated[key] != config.get(key)}
    revision = profiles.save_rules_snapshot(config, changes, expected_revision=payload.expected_revision)
    return {"summary": summary, "revision": revision}


@profiles.config_transaction()
def preview_rules_import(payload):
    config, updated, summary = _prepare_rules_import(payload)
    return {**_inspect_rules(updated), "summary": summary, "revision": profiles.config_revision(config)}


@profiles.config_transaction()
def create_rules_profile(payload):
    name = profiles.sanitize_profile_name(payload.name)
    path, name = profiles.resolve_profile_path(profiles.RULES_PROFILES_PATH, name)
    if Path(path).exists():
        raise FileExistsError("Rules profile already exists")
    validate_rules(payload.rules)
    if payload.activate:
        current = load_configuration()
        if payload.expected_revision != profiles.config_revision(current):
            raise profiles.ConfigConflictError()
    profiles.atomic_write_json(path, profiles.normalize_rules_payload(payload.rules))
    if payload.activate:
        root = profiles.load_root_config()
        root["active_rules_profile"] = name
        profiles.save_root_config(root)
    revision = profiles.config_revision(load_configuration()) if payload.activate else None
    return {"profile": name, "activated": payload.activate, "revision": revision}


def _inspect_rules(config):
    from ModuleFolders.UserInterface.RulePreview import RuleInspector
    return {**RuleInspector(config, _Messages()).inspect(), "rules": rules_payload(config),
            "profile": config.get("active_profile"), "rules_profile": config.get("active_rules_profile")}


@profiles.config_transaction()
def preview_rules(profile=None, rules_profile=None, rules=None, volume=None):
    config = load_configuration(profile, rules_profile)
    if rules is not None:
        config.update(deepcopy(validate_rules(rules, config)))
    revision = profiles.config_revision(config)
    if volume is not None:
        from ModuleFolders.Domain.PromptBuilder.DynamicGlossary import rules_for_volume
        config.update(rules_for_volume(config, volume))
    return {**_inspect_rules(config), "revision": revision}


def export_rules(payload):
    config = load_configuration(payload.profile, payload.rules_profile)
    rules = deepcopy(payload.rules) if payload.rules is not None else rules_payload(config)
    if payload.terms is not None:
        rules["prompt_dictionary_data"] = [term.model_dump() for term in payload.terms]
    validate_rules(rules, validate_entries=False)
    value = rules if payload.format == "structured" else rules.get("prompt_dictionary_data", [])
    return {
        "filename": f"{config['active_rules_profile']}-{payload.format}.json",
        "content": json.dumps(value, ensure_ascii=False, indent=2),
        "revision": profiles.config_revision(config),
    }


def volume_rules(payload):
    from ModuleFolders.Domain.PromptBuilder.DynamicGlossary import rules_for_volume
    config = load_configuration(payload.profile, payload.rules_profile)
    return {"rules": rules_for_volume(config, payload.volume), "revision": profiles.config_revision(config)}


def build_prompt_test(config, text, prompt_content, prompt_id, *, pure_prompt=True, category="Translate",
                      translated_text=None, volume=None):
    from ModuleFolders.Domain.PromptBuilder.PromptBuilder import PromptBuilder
    from ModuleFolders.Infrastructure.TaskConfig.TaskConfig import TaskConfig
    from ModuleFolders.Infrastructure.TaskConfig.TaskType import TaskType
    is_polishing = category == "Polishing"
    task = TaskConfig()
    task.load_config_from_dict(deepcopy(config))
    task.prepare_for_translation(TaskType.POLISH if is_polishing else TaskType.TRANSLATION)
    task.dynamic_glossary_volume = volume
    selection = {"last_selected_id": prompt_id, "prompt_content": prompt_content}
    if pure_prompt:
        for key in ("prompt_dictionary_switch", "exclusion_list_switch", "characterization_switch", "world_building_switch",
                    "writing_style_switch", "translation_example_switch", "few_shot_and_example_switch"):
            setattr(task, key, False)
        task.pre_line_counts = 0
    texts = _sample_lines(text)
    if not texts:
        raise ValueError("Prompt test requires nonempty source text")
    if is_polishing:
        from ModuleFolders.Domain.PromptBuilder.PromptBuilderPolishing import PromptBuilderPolishing
        from ModuleFolders.Infrastructure.TaskConfig.PolishingMode import POLISH_TRANSLATED_TEXT
        task.polishing_prompt_selection = selection
        translations = _sample_lines(translated_text or "")
        if task.polishing_mode_selection == POLISH_TRANSLATED_TEXT and len(translations) != len(texts):
            raise ValueError("Translated polishing requires the same number of original and translated sample lines")
        messages, system, _ = PromptBuilderPolishing.generate_prompt(task, texts, translations, [])
    else:
        task.translation_prompt_selection = selection
        messages, system, _ = PromptBuilder.generate_prompt(task, texts, [], task.source_language)
    return {"messages": messages, "system_prompt": system, "source_lines": len(texts)}, task


def _sample_lines(text):
    return {str(index): line for index, line in enumerate(line for line in text.splitlines() if line.strip())}


def build_prompt(payload, config):
    path = resolve_prompt(payload.prompt_file, payload.category)
    return build_prompt_test(config, payload.text, path.read_text(encoding="utf-8"), path.stem,
                             pure_prompt=payload.pure_prompt, category=payload.category,
                             translated_text=payload.translated_text, volume=payload.volume)


def test_prompt(payload, config, cancel):
    return _test_prepared_prompt(payload, *build_prompt(payload, config), cancel)


def _prompt_fingerprint(prompt, task):
    snapshot = {"prompt": prompt, "provider": task.target_platform, "model": task.model}
    return sha256(json.dumps(snapshot, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()


def preview_prompt(payload, config):
    prompt, task = build_prompt(payload, config)
    return {**prompt, "prompt_fingerprint": _prompt_fingerprint(prompt, task)}


def prepare_prompt_test(payload, config):
    prompt, task = build_prompt(payload, config)
    if payload.expected_prompt_fingerprint != _prompt_fingerprint(prompt, task):
        raise JobConflict("The prompt or model changed. Preview the prompt again before testing.")
    return partial(_test_prepared_prompt, payload, prompt, task)


def _test_prepared_prompt(payload, prompt, task, cancel):
    from ModuleFolders.Base.Base import Base
    from ModuleFolders.Infrastructure.LLMRequester.LLMRequester import LLMRequester
    role = "polishingReq" if payload.category == "Polishing" else "translationReq"
    with Base.independent_request_scope(cancel):
        skip, reasoning, content, input_tokens, output_tokens = LLMRequester().sent_request(
            prompt["messages"], prompt["system_prompt"],
            payload.temp_platform_config or task.get_platform_configuration(role),
        )
    if cancel.is_set():
        raise CancelledJob()
    if skip:
        raise ValueError("Prompt request failed")
    return {"content": content, "reasoning": reasoning, "input_tokens": input_tokens, "output_tokens": output_tokens}
