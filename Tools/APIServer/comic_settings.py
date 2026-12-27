"""Bind the local manga worker to the active AiNiee-Next translation profile."""

import hashlib
import json
import re
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, SecretStr, StrictBool

from ModuleFolders.Infrastructure.ApiSecurity import contains_redacted_secret
from ModuleFolders.Infrastructure.TaskConfig import ConfigProfileService as profiles
from ModuleFolders.Service.TaskRuntime.configuration import update_configuration
from ModuleFolders.Service.TaskRuntime.jobs import JobFailure

_ROUTES = {"vision": "/chat/completions", "edit": "/images/edits"}


def japanese_quotes(config=None):
    from ModuleFolders.Infrastructure.TaskConfig.ConfigRegistry import get_default_value

    key = "japanese_text_quote_style_switch"
    if config is None:
        config = profiles.load_effective_config(create_missing=False)
    return config.get(key, get_default_value(key)) is True


class VisionSetup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    vision_url: str = Field(min_length=1, max_length=1024)
    vision: str = Field(min_length=1, max_length=256)
    vision_api_key: SecretStr | None = Field(default=None, min_length=1, max_length=8192)
    model: str = Field(min_length=1, max_length=200, pattern=r"^\S+$")


class TranslationSetup(VisionSetup):
    confirmed: StrictBool
    save: StrictBool = False
    revision: str = Field(min_length=1, max_length=256)
    edit_url: str = Field(min_length=1, max_length=1024)
    edit: str = Field(default="", max_length=256)
    edit_api_key: SecretStr | None = Field(default=None, min_length=1, max_length=8192)
    edit_model: str = Field(min_length=1, max_length=200, pattern=r"^\S+$")


def api_base(value: str) -> str:
    """Normalize an OpenAI-compatible base or a complete recognition/editing URL."""
    if not isinstance(value, str) or not value or len(value) > 1024 or re.search(r"[\s\\?#@]", value):
        return ""
    try:
        url = httpx.URL(value)
    except (ValueError, httpx.InvalidURL):
        return ""
    local = url.scheme == "http" and url.host in {"127.0.0.1", "localhost", "::1"}
    if (not url.host or url.userinfo or (url.scheme != "https" and not local)
            or url.port == 0 or url.path.startswith("//") or ".." in url.path.split("/")
            or re.search(r"%(?:2f|5c|2e)", value, re.I)):
        return ""
    path = url.raw_path.decode("ascii").rstrip("/") or "/v1"
    for suffix in _ROUTES.values():
        if path.endswith(suffix):
            path = path[:-len(suffix)].rstrip("/")
            break
    return str(url.copy_with(raw_path=path.encode("ascii")))


def _form_url(value):
    # Preserve an explicit root operation so that reopening the form won't insert /v1.
    base = api_base(value)
    return value if base and httpx.URL(base).path == "/" else base


def environment_settings(environ):
    names = [f"AINIEE_MANGA_{role.upper()}_{field}" for role in _ROUTES for field in ("MODEL", "URL", "KEY")]
    if not all(environ.get(name) for name in names):
        return None
    settings = {name: environ[name] for name in names}
    for role, suffix in _ROUTES.items():
        name = f"AINIEE_MANGA_{role.upper()}_URL"
        base = api_base(settings[name])
        if not base:
            raise JobFailure("MANGA_ENDPOINT", "请输入有效的 API 地址。")
        settings[name] = base + suffix
    return settings


def _valid_key(key):
    return (isinstance(key, str) and 0 < len(key) <= 8192 and key.isascii() and key.isprintable()
            and " " not in key and not contains_redacted_secret(key, field_name="api_key"))


def _provider_error():
    return JobFailure("MANGA_PROVIDER", "请刷新漫画翻译配置。")


class RecheckPlan(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    provider: Literal["local", "cloud"]
    model: str = Field(min_length=1, max_length=200, pattern=r"^\S+$")
    api: str | None = Field(default=None, min_length=1, max_length=200)
    scope: Literal["crop", "panel", "page"]
    per_page: int = Field(ge=0, le=3)
    max_calls: int = Field(ge=0, le=100000)

    def check(self, *, preset, supported, confirmed, total, cloud, images):
        if preset != "highres" or not supported or confirmed is not True:
            raise JobFailure("RECHECK_DISABLED", "疑难框预检需要高清预设、新版扩展和单独确认。")
        if total is not None and (type(total) is not int or not 1 <= total <= 100000 or self.max_calls > total):
            raise JobFailure("BUDGET_INVALID", "复检上限不能超过任务总预算。")
        if self.provider == "local":
            from .comic_recheck import MODEL

            if self.api is not None or self.model != MODEL:
                raise JobFailure("RECHECK_CHANGED", "本地预检仅支持指定的 8B 和视觉投影。")
        elif not self.api or cloud is not True or images is not True:
            raise JobFailure("CLOUD_DISABLED", "请单独确认疑难框范围和 OCR 预设。")

    def service_identity(self, settings):
        route = settings.vision_preset(self.api)
        if route["model"] != self.model:
            raise JobFailure("RECHECK_CHANGED", "疑难复检模型已变化，请重新确认。")
        # This phase verifies the preset without passing its credential or URL to the worker.
        identity = [settings.profile, self.api, route["url"], route["model"]]
        return hashlib.sha256(json.dumps(identity, ensure_ascii=False).encode()).hexdigest()


class ImageSettings:
    def __init__(self, state=None):
        if state is not None and (not state["running"] or state["external"]):
            raise JobFailure("MANGA_EXTERNAL", "请在外部扩展中配置翻译。")
        with profiles.config_transaction():
            config = profiles.load_effective_config(create_missing=False)
            self.revision = profiles.config_revision(config)
        self.profile = config["active_profile"]
        self.japanese_quotes = japanese_quotes(config)
        saved = config.get("comic_translation")
        self.saved = saved if isinstance(saved, dict) else {}
        # Earlier profiles stored a single shared origin.
        addresses = {role: _form_url(self.saved.get(role + "_url", self.saved.get("origin", "")))
                     for role in _ROUTES}
        self.bases = {role: api_base(value) for role, value in addresses.items()}
        self.keys = {}
        self.urls = {}
        choices = []
        platforms = config.get("platforms", {})
        for identifier, item in platforms.items():
            if not isinstance(item, dict) or identifier in {"@input", "@profile"}:
                continue
            base = api_base(item.get("api_url"))
            if not base:
                continue
            raw = item.get("api_key")
            keys = raw if isinstance(raw, list) else re.split(r"[,\r\n]+", str(raw or ""))
            key = next((k.strip() for k in keys if isinstance(k, str) and k.strip()), "")
            if _valid_key(key):
                self.keys[identifier] = key
                self.urls[identifier] = base
                choices.append({"id": identifier, "name": item.get("name") or identifier,
                                "model": item.get("model") or "", "url": _form_url(item["api_url"])})
        selected = config.get("api_settings", {}).get("translate") or config.get("target_platform")
        text = platforms.get(selected) or {}
        from .comic_language import selections
        self.options = {
            **selections(config),
            "vision_url": addresses["vision"], "edit_url": addresses["edit"],
            "edit_model": self.saved.get("edit_model", ""), "choices": choices, "revision": self.revision,
            "text_model": text.get("model") or "", "text_name": text.get("name") or selected or "",
            "profile": self.profile, "model": self.saved.get("model", ""),
            "vision": self._selection("vision"), "edit": self._selection("edit"),
        }

    def vision_preset(self, preset):
        selected=next((item for item in self.options["choices"] if item["id"]==preset),None)
        if not selected or not selected["model"]:
            raise _provider_error()
        return self.recognition(VisionSetup(vision_url=selected["url"],vision=preset,model=selected["model"]))

    def terminal_routes(self, *, recognition_only):
        data = self.options
        if recognition_only:
            vision = self.recognition(VisionSetup(**{k: data[k] for k in ("vision", "vision_url", "model")}))
            return {"AINIEE_MANGA_VISION_" + k.upper(): v for k, v in vision.items()}
        fields = ("vision", "vision_url", "model", "edit", "edit_url", "edit_model", "revision")
        return self.resolve(TranslationSetup(confirmed=True, **{k: data[k] for k in fields}))

    def _selection(self, role):
        if self.bases[role] and _valid_key(self.saved.get(role + "_api_key")):
            return "@profile"
        provider = self.saved.get(role)
        if not isinstance(provider, str) or not provider:
            return ""
        return provider if self.urls.get(provider) == self.bases[role] else "@input"

    def _resolve(self, role, source, supplied, base):
        if (source == "@input") != (supplied is not None):
            raise _provider_error()
        if supplied is not None:
            key = supplied.get_secret_value()
        elif source == "@profile" and self.bases[role] == base:
            key = self.saved.get(role + "_api_key")
        elif self.urls.get(source) == base:
            key = self.keys.get(source)
        else:
            raise JobFailure("MANGA_KEY_ORIGIN", "接口地址已改变，请为新地址单独配置密钥。")
        if not _valid_key(key):
            raise _provider_error()
        return key

    def recognition(self, body: VisionSetup):
        base = api_base(body.vision_url)
        if not base:
            raise JobFailure("MANGA_ENDPOINT", "请输入有效的 API 地址。")
        return {
            "url": base + _ROUTES["vision"], "model": body.model,
            "key": self._resolve("vision", body.vision, body.vision_api_key, base),
        }

    def resolve(self, body):
        if body.revision != self.revision or not self.options["text_model"]:
            raise _provider_error()
        recognition = self.recognition(body)
        edit_base = api_base(body.edit_url)
        if not edit_base:
            raise JobFailure("MANGA_ENDPOINT", "请输入有效的 API 地址。")
        vision = recognition["key"]
        if not body.edit and (body.edit_api_key is not None or recognition["url"] != edit_base + _ROUTES["vision"]):
            raise JobFailure("MANGA_KEY_ORIGIN", "接口地址不同时，请分别配置密钥。")
        edit = self._resolve("edit", body.edit, body.edit_api_key, edit_base) if body.edit else vision
        return {
            "AINIEE_MANGA_VISION_MODEL": body.model, "AINIEE_MANGA_EDIT_MODEL": body.edit_model,
            "AINIEE_MANGA_VISION_URL": recognition["url"],
            "AINIEE_MANGA_EDIT_URL": edit_base + _ROUTES["edit"],
            "AINIEE_MANGA_VISION_KEY": vision, "AINIEE_MANGA_EDIT_KEY": edit,
        }

    def save(self, body, env, caller):
        # Clear the former source on replacement. Provider selections only persist their IDs.
        values = {"model": body.model, "edit_model": body.edit_model, "origin": ""}
        for role, source in (("vision", body.vision), ("edit", body.edit)):
            values[role + "_url"] = _form_url(env[f"AINIEE_MANGA_{role.upper()}_URL"])
            key = env[f"AINIEE_MANGA_{role.upper()}_KEY"]
            values[role] = source if source in self.keys else ""
            values[role + "_api_key"] = key if source in {"@input", "@profile"} else ""
        update_configuration({"comic_translation": values, "_config_revision": self.revision}, caller)
