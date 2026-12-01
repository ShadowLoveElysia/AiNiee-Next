"""Public transport models for the shared multi-book preflight service."""
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, model_validator

from ModuleFolders.Infrastructure.BatchContract import BatchSpec
from Tools.APIServer.contracts import TaskPayload


class BatchDecisions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    book_policy: Literal["keep", "match"] | None = None
    risk_policy: Literal["auto", "accept", "cancel"] | None = None
    risk_confirmed: StrictBool = False
    incremental_policy: Literal["use", "skip", "continue"] | None = None
    confirmed: StrictBool = False


class BatchPreflightPayload(TaskPayload):
    inputs: list[str | dict[str, Any]] = Field(min_length=1)
    max_parallel_books: StrictInt | None = Field(default=None, ge=1)
    volume_map: dict[str, Any] = Field(default_factory=dict)
    concurrency_budget: dict[Literal["translate", "polish"], Annotated[StrictInt, Field(ge=1)]] = Field(default_factory=dict)
    decisions: BatchDecisions = Field(default_factory=BatchDecisions)

    @model_validator(mode="after")
    def validate_task_contract(self):
        BatchSpec.from_mapping(self.to_batch_mapping())
        return self

    def to_batch_mapping(self) -> dict:
        return self.model_dump(exclude_none=True)


class BatchStartPayload(BatchPreflightPayload):
    preflight_version: str = Field(min_length=1)

    def to_batch_mapping(self) -> dict:
        return self.model_dump(exclude={"preflight_version"}, exclude_none=True)
