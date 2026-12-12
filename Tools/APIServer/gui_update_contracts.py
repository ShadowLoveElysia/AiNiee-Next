"""Strict GUI update records without exposing application configuration."""
from typing import Literal
import uuid

from pydantic import BaseModel, ConfigDict, Field, StrictBool
from ModuleFolders.Infrastructure.Update.GuiUpdateSources import UpdateSource
from Tools.APIServer.job_contracts import JobResponse

Channel = Literal["stable", "beta", "dev"]


class GuiAboutResponse(BaseModel):
    project_name: str
    project_url: str
    logo_url: str
    current_version: str
    current_commit: str | None
    desktop: bool
    installation_kind: Literal["source", "portable", "installer"]


class GuiUpdatePreferences(BaseModel):
    source: UpdateSource = "github"
    channel: Channel
    auto_check: bool
    revision: str


class GuiUpdatePreferencesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source: UpdateSource = "github"
    channel: Channel
    auto_check: StrictBool
    expected_revision: str = Field(min_length=1, max_length=128)


class GuiUpdateCheckRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source: UpdateSource = "github"
    channel: Channel


class GuiUpdateTarget(BaseModel):
    source: UpdateSource = "github"
    id: str
    version: str
    tag: str | None
    commit: str | None
    title: str
    notes: str
    url: str
    installable: bool
    unavailable_reason: str | None
    installation_kind: Literal["source", "portable", "installer"]


class GuiUpdateCheckResponse(BaseModel):
    source: UpdateSource = "github"
    channel: Channel
    current_version: str
    current_commit: str | None
    update_available: bool
    target: GuiUpdateTarget | None


class GuiUpdateStartRequest(GuiUpdateCheckRequest):
    target_id: uuid.UUID
    request_id: uuid.UUID
    confirmed: StrictBool = False


class GuiUpdateCancelResponse(BaseModel):
    cancel_requested: bool
    job: JobResponse | None
