"""Typed, noninteractive entry points for the glossary and rules menus."""
from fastapi import APIRouter, HTTPException, Request, Response

from ModuleFolders.Infrastructure.ApiSecurity import is_mcp_request
from ModuleFolders.Infrastructure.TaskConfig.ConfigProfileService import ConfigConflictError, config_transaction
from ModuleFolders.Service.TaskRuntime import review, timeline
from ModuleFolders.Service.TaskRuntime.jobs import JobConflict, JobFailure, get_job_manager
from Tools.APIServer.job_contracts import JobResponse
from Tools.APIServer.responses import ERROR_RESPONSES
from Tools.APIServer.review_contracts import (
    GlossaryAnalyzeRequest, GlossaryFrequencyRequest, GlossaryScanRequest,
    PromptPreviewResponse, PromptTestRequest, ReviewData, RulesPreviewRequest,
    RuleVolumeRequest, RuleVolumeEditRequest, RulesCreateRequest, RulesCreateResponse, RulesExportRequest,
    RulesExportResponse, RulesImportRequest, RulesImportResponse, TermTranslateRequest,
    RulesParseRequest,
)

router = APIRouter(prefix="/api/review", tags=["review"])


def _approve_source(payload, request):
    if is_mcp_request(request) and not payload.user_confirmed_external_processing:
        raise HTTPException(status_code=409, detail="Approve external processing of these sources before this operation")


def _invoke(function, *args):
    try:
        return function(*args)
    except review.RulesImportTooLarge as exc:
        raise HTTPException(status_code=413, detail="JSON file exceeds the 20 MB import limit") from exc
    except (ConfigConflictError, FileExistsError, JobConflict) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except JobFailure as exc:
        raise HTTPException(status_code=422, detail=exc.public_message[:1000]) from exc
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Requested resource does not exist") from exc
    except (RuntimeError, ImportError) as exc:
        raise HTTPException(status_code=503, detail="The requested review capability is unavailable") from exc


def _start(kind, payload, request, work, *, prepare=None):
    _approve_source(payload, request)
    if not payload.confirmed:
        raise HTTPException(status_code=409, detail="Confirm this model request before starting it")
    with config_transaction():
        config = _invoke(review.load_configuration, payload.profile, payload.rules_profile)
        if kind == "glossary_analysis":
            from ModuleFolders.Service.TaskRuntime.extraction_review import rules_revision
            config["_analysis_rules_revision"] = rules_revision(config["active_rules_profile"])
    if getattr(payload, "temp_platform_config", None):
        from ModuleFolders.Infrastructure.ApiSecurity import contains_redacted_secret
        if contains_redacted_secret(payload.temp_platform_config):
            raise HTTPException(status_code=422, detail="A redacted placeholder is not a usable provider credential")
    with_progress = kind == "glossary_analysis"
    if prepare:
        run = _invoke(prepare, payload, config)
    elif with_progress:
        run = lambda cancel, report: work(payload, config, cancel, report)
    else:
        run = lambda cancel: work(payload, config, cancel)
    try:
        return get_job_manager().start(kind, run, with_progress=with_progress,
                                       metadata={"requires_external_confirmation": True})
    except JobConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/glossary/scan", response_model=ReviewData, responses=ERROR_RESPONSES)
def scan_glossary(payload: GlossaryScanRequest, request: Request):
    _approve_source(payload, request)
    return {"data": _invoke(review.scan_glossary, payload)}


@router.post("/glossary/frequency", response_model=ReviewData, responses=ERROR_RESPONSES)
def glossary_frequency(payload: GlossaryFrequencyRequest, request: Request):
    _approve_source(payload, request)
    return {"data": _invoke(review.frequency, payload)}


@router.post("/glossary/analyze", response_model=JobResponse, responses=ERROR_RESPONSES)
def analyze_glossary(payload: GlossaryAnalyzeRequest, request: Request):
    return _start("glossary_analysis", payload, request, review.analyze_glossary)


@router.post("/glossary/translate", response_model=JobResponse, responses=ERROR_RESPONSES)
def translate_glossary(payload: TermTranslateRequest, request: Request):
    return _start("glossary_translation", payload, request, review.translate_terms)


@router.post("/rules/preview", response_model=ReviewData, responses=ERROR_RESPONSES)
def preview_rules(payload: RulesPreviewRequest):
    return {"data": _invoke(review.preview_rules, payload.profile, payload.rules_profile, payload.rules, payload.volume)}


@router.post("/rules/volume", response_model=ReviewData, responses=ERROR_RESPONSES)
def rules_for_volume(payload: RuleVolumeRequest):
    return {"data": _invoke(review.volume_rules, payload)}


@router.post("/rules/timeline", response_model=ReviewData, responses=ERROR_RESPONSES)
def rules_timeline(payload: RulesPreviewRequest, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return {"data": _invoke(timeline.rules_timeline, payload.profile, payload.rules_profile, payload.rules)}


@router.post("/rules/volume-edit", response_model=ReviewData, responses=ERROR_RESPONSES)
def edit_rule_volume(payload: RuleVolumeEditRequest, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return {"data": _invoke(timeline.edit_rule_volume, payload)}


@router.post("/rules/import", response_model=RulesImportResponse, responses=ERROR_RESPONSES)
def import_rules(payload: RulesImportRequest):
    return _invoke(review.import_rules, payload)


@router.post("/rules/import-preview", response_model=ReviewData, responses=ERROR_RESPONSES)
def preview_rules_import(payload: RulesImportRequest):
    return {"data": _invoke(review.preview_rules_import, payload)}


@router.post("/rules/parse", response_model=ReviewData, responses=ERROR_RESPONSES)
def parse_rules(payload: RulesParseRequest, request: Request, response: Response):
    if payload.path is not None:
        from Tools.APIServer import application
        if is_mcp_request(request) or not application._has_valid_web_session(request):
            raise HTTPException(403, "File import requires an authenticated Web session")
    response.headers["Cache-Control"] = "no-store"
    try:
        return {"data": _invoke(review.parse_rules, payload)}
    except PermissionError as exc:
        raise HTTPException(403, "Cannot read the selected JSON file") from exc
    except OSError as exc:
        raise HTTPException(503, "Cannot read the selected JSON file") from exc


@router.post("/rules/create", response_model=RulesCreateResponse, responses=ERROR_RESPONSES)
def create_rules_profile(payload: RulesCreateRequest):
    return _invoke(review.create_rules_profile, payload)


@router.post("/rules/export", response_model=RulesExportResponse, responses=ERROR_RESPONSES)
def export_rules(payload: RulesExportRequest):
    return _invoke(review.export_rules, payload)


@router.post("/prompt/preview", response_model=PromptPreviewResponse, responses=ERROR_RESPONSES)
def preview_prompt(payload: PromptTestRequest, request: Request):
    _approve_source(payload, request)
    config = _invoke(review.load_configuration, payload.profile, payload.rules_profile)
    return _invoke(review.preview_prompt, payload, config)


@router.post("/prompt/test", response_model=JobResponse, responses=ERROR_RESPONSES)
def test_prompt(payload: PromptTestRequest, request: Request):
    return _start("prompt_test", payload, request, review.test_prompt,
                  prepare=review.prepare_prompt_test if payload.expected_prompt_fingerprint else None)
