"""Explicit maintenance requests; no arbitrary command or download URL input."""
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, StrictBool


class MaintenanceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmed: StrictBool = False


class UpdateRequest(MaintenanceRequest):
    target: Literal["application", "web"] = "application"
    channel: Literal["stable", "preview", "main", "local", "build"] = "stable"
    archive_name: str | None = None


class UpdateInfoResponse(BaseModel):
    local_version: str
    commit: dict[str, Any] | None = None
    stable: dict[str, Any] | None = None
    preview: dict[str, Any] | None = None


class MaintenanceResult(BaseModel):
    success: bool
    revision: str | None = None
    restart_required: bool = False
