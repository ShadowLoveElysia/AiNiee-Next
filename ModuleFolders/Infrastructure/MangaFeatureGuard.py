"""Compatibility boundary for retired built-in manga entry points."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import asdict, dataclass, field
from pathlib import Path


MANGA_RETIRED_CODE = "MANGA_FEATURE_RETIRED"
MANGA_RETIRED_MESSAGE = (
    "内置漫画引擎已退役。新工程请在新版 WebUI 的漫画翻译页配合独立扩展 ainiee-manga 使用。"
    "旧漫画工程、成品、模型与 Profile 均保留；请使用退役前版本读取旧工程。"
)


def manga_request_detected(payload: Mapping[str, object]) -> bool:
    """Check only task and override containers, never arbitrary source content."""
    pending = [payload]
    visited: set[int] = set()
    while pending:
        current = pending.pop()
        if id(current) in visited:
            continue
        visited.add(id(current))
        if any(str(current.get(key) or "").strip().lower() == "manga" for key in ("task", "task_type", "type")):
            return True
        for key, value in current.items():
            if not isinstance(key, str) or (key != "manga" and not key.startswith("manga_")):
                continue
            if isinstance(value, str) and value.strip().lower() in {"", "false", "off", "no", "0"}:
                continue
            if value not in (None, False, ""):
                return True
        runtime = current.get("runtime_overrides")
        if isinstance(runtime, Mapping):
            pending.append(runtime)
        overrides = current.get("step_overrides")
        if isinstance(overrides, Mapping):
            pending.extend(value for value in overrides.values() if isinstance(value, Mapping))
        steps = current.get("workflow_steps")
        if isinstance(steps, (list, tuple)):
            pending.extend(step for step in steps if isinstance(step, Mapping))
    return False


@dataclass(slots=True)
class MangaFeatureStatus:
    available: bool = False
    message: str = MANGA_RETIRED_MESSAGE
    message_key: str = "manga_feature_retired"
    message_args: list[object] = field(default_factory=list)
    details: list[str] = field(default_factory=list)
    missing_model_ids: list[str] = field(default_factory=list)
    issues: list[dict[str, object]] = field(default_factory=list)
    import_error: str = ""

    def user_message(self) -> str:
        return " ".join(dict.fromkeys(part.strip() for part in (self.message, *self.details) if part.strip()))

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


def get_manga_feature_status(
    *,
    config_snapshot: dict[str, object] | None = None,
    require_models: bool = False,
    model_root_dir: str | Path | None = None,
) -> MangaFeatureStatus:
    return MangaFeatureStatus(issues=[{"code": MANGA_RETIRED_CODE, "message": MANGA_RETIRED_MESSAGE}])
