from typing import Any, Literal
from pydantic import BaseModel, Field, StrictBool


class ControlRequest(BaseModel):
    task_id: str
    action: Literal["pause", "resume", "decrease_threads", "increase_threads", "decrease_batch", "increase_batch", "skip_file", "switch_api"]
    expected_context_id: str | None = None
    expected_file: str | None = None


class ControlResponse(BaseModel):
    command_id: str
    task_id: str
    context_id: str
    action: str
    status: Literal["queued", "delivered", "processed", "rejected", "expired"]
    state: dict[str, Any] = Field(default_factory=dict)
    reason: str | None = None


class ControlSnapshot(BaseModel):
    context_id: str
    state: dict[str, Any] = Field(default_factory=dict)
    last_command: ControlResponse | None = None


class WorkerControlRequest(BaseModel):
    task_id: str
    context_id: str
    command_id: str | None = None
    state: dict[str, int | bool | str] | None = None
    applied: StrictBool | None = None
    reason: str | None = None
