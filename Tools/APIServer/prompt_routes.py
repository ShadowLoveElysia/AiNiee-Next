"""Browser prompt editing with independent file and settings revisions."""
from typing import Literal
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from ModuleFolders.Infrastructure.TaskConfig.ConfigProfileService import ConfigConflictError
from ModuleFolders.Service.TaskRuntime import prompts
from Tools.APIServer.provider_routes import _web_caller
from Tools.APIServer.responses import ERROR_RESPONSES


router = APIRouter(prefix="/api/prompt-documents", tags=["prompts"])


class PromptSave(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: str = Field(max_length=2_000_000)
    expected_revision: str = Field(min_length=1)


class PromptApply(BaseModel):
    model_config = ConfigDict(extra="forbid")
    profile: str = Field(min_length=1)
    category: Literal["Translate", "Polishing"]
    filename: str = Field(min_length=1)
    expected_revision: str = Field(min_length=1)
    template_revision: str = Field(min_length=1)


class PromptDocument(BaseModel):
    filename: str
    category: str
    content: str
    revision: str
    readonly: bool


class PromptSettings(BaseModel):
    profile: str
    revision: str
    selections: dict[str, dict]


def _call(function, *args):
    try:
        return function(*args)
    except ConfigConflictError as exc:
        raise HTTPException(409, "The prompt or profile changed; reload before saving") from exc
    except FileNotFoundError as exc:
        raise HTTPException(404, "Prompt file does not exist") from exc
    except PermissionError as exc:
        raise HTTPException(403, "This prompt is read-only") from exc
    except (ValueError, UnicodeError) as exc:
        raise HTTPException(422, "Invalid prompt file or selection") from exc
    except OSError as exc:
        raise HTTPException(503, "Prompt storage is unavailable") from exc


@router.get("/settings", response_model=PromptSettings, responses=ERROR_RESPONSES)
def prompt_settings(request: Request, response: Response, profile: str | None = None):
    _web_caller(request)
    response.headers["Cache-Control"] = "no-store"
    return _call(prompts.settings, profile)


@router.post("/apply", response_model=PromptSettings, responses=ERROR_RESPONSES)
def apply_prompt(payload: PromptApply, request: Request):
    _web_caller(request)
    return _call(prompts.apply_prompt, payload)


@router.get("/{category}/{filename}", response_model=PromptDocument, responses=ERROR_RESPONSES)
def read_prompt(category: str, filename: str, request: Request, response: Response):
    _web_caller(request)
    response.headers["Cache-Control"] = "no-store"
    return _call(prompts.document, category, filename)


@router.put("/{category}/{filename}", response_model=PromptDocument, responses=ERROR_RESPONSES)
def save_prompt(category: str, filename: str, payload: PromptSave, request: Request):
    _web_caller(request)
    return _call(prompts.save_document, category, filename, payload.content, payload.expected_revision)
