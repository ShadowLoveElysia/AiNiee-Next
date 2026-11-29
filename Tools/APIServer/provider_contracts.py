"""Secret-safe provider settings and local logo contracts."""
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class ProviderRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ProviderUpdateRequest(ProviderRequest):
    expected_revision: str = Field(min_length=1)
    values: dict[str, Any]


class ProviderCreateRequest(ProviderRequest):
    name: str = Field(min_length=1, max_length=100)
    template_id: str | None = None
    expected_revision: str = Field(min_length=1)


class ProviderSelectRequest(ProviderRequest):
    task: Literal["translate", "polish", "both"]
    expected_revision: str = Field(min_length=1)


class ProviderOrderRequest(ProviderRequest):
    ids: list[str] = Field(max_length=5000)
    expected_revision: str = Field(min_length=1)


class ProviderDuplicateRequest(ProviderRequest):
    name: str = Field(min_length=1, max_length=100)
    expected_revision: str = Field(min_length=1)


class ProviderLogoPathRequest(ProviderRequest):
    path: str = Field(min_length=1, max_length=4096)


class ProviderLogo(BaseModel):
    id: str
    name: str
    url: str


class ProviderSummary(BaseModel):
    id: str
    name: str
    group: str
    api_format: str
    api_url: str
    model: str
    icon: str
    available_models: list[str]
    custom_models: list[str]
    configured: dict[str, bool]
    masked_credentials: dict[str, str]
    values: dict[str, Any]
    selected_for: list[str]


class ProviderTemplate(BaseModel):
    id: str
    name: str
    group: str
    api_format: str
    api_url: str
    model: str
    icon: str
    available_models: list[str]
    custom_models: list[str]


class ProvidersDocument(BaseModel):
    providers: list[ProviderSummary]
    revision: str
    profile: str
    catalog: list[ProviderTemplate]
    icons: list[ProviderLogo]
    formats: list[str]
    order: list[str]
