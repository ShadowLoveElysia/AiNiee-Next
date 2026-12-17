import json
import re
from ModuleFolders.Base.Base import Base
from ModuleFolders.Infrastructure.LLMRequester.LLMClientFactory import LLMClientFactory
from ModuleFolders.Infrastructure.LLMRequester.ErrorClassifier import ErrorClassifier, ErrorType
from ModuleFolders.Infrastructure.LLMRequester.ProviderFingerprint import ProviderFingerprint, StreamSupportCache
from ModuleFolders.Infrastructure.LLMRequester.SdkRequestMode import is_openai_sdk_mode
from ModuleFolders.Infrastructure.LLMRequester.ModelConfigHelper import ModelConfigHelper


# 接口请求器
def _request_failure(error):
    """Expose only typed transport evidence, never provider text, credentials or request bodies."""
    import httpx

    response = getattr(error, "response", None)
    status = getattr(response, "status_code", None) or getattr(error, "status_code", None)
    data = {"reason": "unconfirmed"}
    if isinstance(status, int) and 400 <= status <= 599:
        data["http_status"] = status
        if status in (400, 401, 403, 404, 405, 413, 415, 422, 429):
            data["reason"] = "rejected"
    if response is not None:
        request_id = getattr(response, "headers", {}).get("x-request-id", "")
        if re.fullmatch(r"[a-zA-Z0-9_.:-]{1,128}", request_id):
            data["request_id"] = request_id
    cause = error
    for _ in range(6):
        if cause is None or status is not None:
            break
        if isinstance(cause, (httpx.ConnectError, httpx.ConnectTimeout)):
            data["reason"] = "connect"
            break
        if isinstance(cause, (httpx.ReadError, httpx.ReadTimeout, httpx.RemoteProtocolError)):
            data["reason"] = "read"
            break
        if isinstance(cause, json.JSONDecodeError):
            data["reason"] = "decode"
            break
        cause = cause.__cause__
    return data


class OpenaiRequester(StreamSupportCache, Base):

    def get_model_list(self, platform_config):
        from ModuleFolders.Infrastructure.LLMRequester.ModelDiscovery import discover_models
        return discover_models(platform_config, "OpenAI")
    def __init__(self) -> None:
        pass

    def _is_deepseek_request(self, platform_config: dict, model_name: str) -> bool:
        target_platform = str(platform_config.get("target_platform") or "").strip().lower()
        api_url = str(platform_config.get("api_url") or "").strip().lower()
        normalized_model = str(model_name or "").strip().lower()
        return (
            target_platform == "deepseek"
            or normalized_model.startswith("deepseek")
            or "deepseek" in api_url
        )

    def _merge_extra_body(self, request_body: dict, extra_body: dict, nested: bool = False) -> None:
        if not extra_body or not isinstance(extra_body, dict):
            return

        if nested:
            merged = request_body.get("extra_body", {})
            if not isinstance(merged, dict):
                merged = {}
            merged.update(extra_body)
            request_body["extra_body"] = merged
        else:
            request_body.update(extra_body)

    def _apply_deepseek_compatibility(self, request_body: dict, platform_config: dict, tool_mode: bool = False) -> None:
        think_switch = bool(platform_config.get("think_switch"))
        think_depth = platform_config.get("think_depth")
        use_sdk = is_openai_sdk_mode(platform_config)

        thinking = {
            "type": "enabled" if think_switch else "disabled",
        }
        if think_switch and think_depth not in (None, "", 0, "0"):
            request_body["reasoning_effort"] = think_depth
        else:
            request_body.pop("reasoning_effort", None)

        if use_sdk:
            self._merge_extra_body(request_body, {"thinking": thinking}, nested=True)
        else:
            request_body["thinking"] = thinking

        if tool_mode:
            request_body.pop("tool_choice", None)

    def _parse_sse_response(self, raw_text: str) -> tuple[str, str, int, int]:
        """解析SSE格式响应"""
        import json
        full_content = ""
        full_think = ""
        usage = {"prompt_tokens": 0, "completion_tokens": 0}
        lines = raw_text.split("\n")
        for line in lines:
            if line.startswith("data:"):
                json_str = line.replace("data:", "").strip()
                if json_str == "[DONE]":
                    break
                try:
                    res_json = json.loads(json_str)
                    if isinstance(res_json, dict) and "choices" in res_json:
                        choice = res_json["choices"][0]
                        delta = choice.get("delta", {})
                        c = delta.get("content", "")
                        if c:
                            full_content += c
                        t = delta.get("reasoning_content", "")
                        if t:
                            full_think += t
                    if isinstance(res_json, dict) and "usage" in res_json and res_json["usage"]:
                        usage["prompt_tokens"] = res_json["usage"].get("prompt_tokens", 0)
                        usage["completion_tokens"] = res_json["usage"].get("completion_tokens", 0)
                except:
                    continue
        return full_think, full_content, int(usage["prompt_tokens"]), int(usage["completion_tokens"])

    def _parse_json_response(self, response_json: dict) -> tuple[str, str, int, int]:
        """解析JSON格式响应"""
        message = response_json["choices"][0]["message"]
        content = message.get("content", "")

        # 自适应提取推理过程
        response_think = ""
        response_content = content
        if content and "</think>" in content:
            splited = content.split("</think>")
            response_think = splited[0].removeprefix("<think>").replace("\n\n", "\n")
            response_content = splited[-1]
        else:
            response_think = message.get("reasoning_content", "")

        prompt_tokens = response_json.get("usage", {}).get("prompt_tokens", 0)
        completion_tokens = response_json.get("usage", {}).get("completion_tokens", 0)

        return response_think, response_content, int(prompt_tokens), int(completion_tokens)

    def _do_request(self, api_url: str, api_key: str, request_body: dict,
                    request_timeout: int, use_stream: bool) -> tuple[bool, str, str, int, int]:
        """执行实际的HTTP请求"""
        import httpx

        if Base.request_stopped():
            return True, "STOPPED", "Task stopped by user", 0, 0

        request_body["stream"] = use_stream
        if use_stream:
            request_body["stream_options"] = {"include_usage": True}

        auth_headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
        }

        with httpx.Client(timeout=request_timeout) as http_client:
            resp = http_client.post(api_url, json=request_body, headers=auth_headers)

            if not Base.is_task_session_active():
                return True, "STOPPED", "Task stopped by user", 0, 0

            if resp.status_code != 200:
                raise httpx.HTTPStatusError(f"HTTP {resp.status_code}: {resp.text}", request=resp.request, response=resp)

            raw_text = resp.text.strip()

            # 处理 SSE 格式或普通 JSON 格式
            if raw_text.startswith("data:"):
                think, content, pt, ct = self._parse_sse_response(raw_text)
                return False, think, content, pt, ct
            else:
                response_json = resp.json()
                think, content, pt, ct = self._parse_json_response(response_json)
                return False, think, content, pt, ct

    def _do_request_sdk(self, client, request_body: dict,
                        request_timeout: int, use_stream: bool = False) -> tuple[bool, str, str, int, int]:
        """Execute one SDK attempt; the project requester owns retries."""
        if Base.request_stopped():
            return True, "STOPPED", "Task stopped by user", 0, 0

        options = {**request_body, "stream": use_stream}
        if isinstance(options.get("extra_body"), dict):
            options["extra_body"] = {key: value for key, value in options["extra_body"].items()
                                     if key not in ("stream", "stream_options")}
        if use_stream:
            options["stream_options"] = {**(options.get("stream_options") or {}), "include_usage": True}
        else:
            options.pop("stream_options", None)
        response = client.with_options(max_retries=0).chat.completions.create(
            timeout=request_timeout, **options
        )
        if use_stream:
            content_parts, think_parts = [], []
            prompt_tokens, completion_tokens = 0, 0
            try:
                if Base.request_stopped() or not Base.is_task_session_active():
                    return True, "STOPPED", "Task stopped by user", 0, 0
                raw_response = getattr(response, "response", None)
                content_type = raw_response.headers.get("content-type", "").split(";", 1)[0].lower() if raw_response is not None else ""
                if content_type == "application/json" or content_type.endswith("+json"):
                    raw_response.read()
                    think, content, prompt_tokens, completion_tokens = self._parse_json_response(raw_response.json())
                    content_parts.append(content or "")
                    think_parts.append(think or "")
                else:
                    for chunk in response:
                        if Base.request_stopped() or not Base.is_task_session_active():
                            return True, "STOPPED", "Task stopped by user", 0, 0
                        usage = getattr(chunk, "usage", None)
                        if usage is not None:
                            prompt_tokens = getattr(usage, "prompt_tokens", 0) or 0
                            completion_tokens = getattr(usage, "completion_tokens", 0) or 0
                        choices = getattr(chunk, "choices", None) or []
                        if choices:
                            delta = choices[0].delta
                            if content := getattr(delta, "content", None):
                                content_parts.append(content)
                            if think := getattr(delta, "reasoning_content", None):
                                think_parts.append(think)
            finally:
                response.close()
            response_content = "".join(content_parts)
            response_think = "".join(think_parts)
        else:
            message = response.choices[0].message
            response_content = message.content or ""
            response_think = getattr(message, "reasoning_content", "") or ""
            prompt_tokens = response.usage.prompt_tokens if response.usage else 0
            completion_tokens = response.usage.completion_tokens if response.usage else 0

        if Base.request_stopped() or not Base.is_task_session_active():
            return True, "STOPPED", "Task stopped by user", 0, 0
        if response_content and "</think>" in response_content:
            splited = response_content.split("</think>")
            response_think = splited[0].removeprefix("<think>").replace("\n\n", "\n")
            response_content = splited[-1]
        return False, response_think, response_content, int(prompt_tokens), int(completion_tokens)

    @staticmethod
    def _is_stream_unsupported_error(error) -> bool:
        if getattr(error, "status_code", None) not in (400, 404, 405, 415, 422, 501):
            return False
        detail = str(error).lower()
        return "stream" in detail and any(marker in detail for marker in (
            "not supported", "unsupported", "not support", "not implemented", "not allowed",
            "must be false", "only non-stream", "only non stream", "unknown parameter", "unrecognized",
        ))

    def _remember_sdk_stream_support(self, api_url, model_name, supported):
        try:
            self._set_stream_support_status(api_url, model_name, supported)
        except Exception:
            self.debug("The streaming capability cache could not be updated.")

    def _parse_tool_call_response_sdk(self, response, expected_tool_name: str) -> tuple[str, dict]:
        message = response.choices[0].message
        response_content = message.content or ""

        response_think = ""
        if response_content and "</think>" in response_content:
            splited = response_content.split("</think>")
            response_think = splited[0].removeprefix("<think>").replace("\n\n", "\n")
        else:
            response_think = getattr(message, "reasoning_content", "") or ""

        tool_calls = getattr(message, "tool_calls", None) or []
        if not tool_calls:
            raise ValueError("Tool call required but no tool_calls were returned.")

        for tool_call in tool_calls:
            function = getattr(tool_call, "function", None)
            tool_name = getattr(function, "name", "")
            arguments = getattr(function, "arguments", "") or ""
            if tool_name != expected_tool_name:
                continue

            if isinstance(arguments, dict):
                return response_think, arguments

            parsed_arguments = json.loads(arguments)
            if not isinstance(parsed_arguments, dict):
                raise ValueError("Tool call arguments must be a JSON object.")
            return response_think, parsed_arguments

        raise ValueError(f"Expected tool '{expected_tool_name}' was not called.")

    def _parse_tool_call_response_json(self, response_json: dict, expected_tool_name: str) -> tuple[str, dict]:
        message = response_json["choices"][0]["message"]
        response_content = message.get("content", "") or ""

        response_think = ""
        if response_content and "</think>" in response_content:
            splited = response_content.split("</think>")
            response_think = splited[0].removeprefix("<think>").replace("\n\n", "\n")
        else:
            response_think = message.get("reasoning_content", "") or ""

        tool_calls = message.get("tool_calls", []) or []
        if not tool_calls:
            raise ValueError("Tool call required but no tool_calls were returned.")

        for tool_call in tool_calls:
            function = tool_call.get("function", {}) if isinstance(tool_call, dict) else {}
            tool_name = function.get("name", "")
            arguments = function.get("arguments", "") or ""
            if tool_name != expected_tool_name:
                continue

            if isinstance(arguments, dict):
                return response_think, arguments

            parsed_arguments = json.loads(arguments)
            if not isinstance(parsed_arguments, dict):
                raise ValueError("Tool call arguments must be a JSON object.")
            return response_think, parsed_arguments

        raise ValueError(f"Expected tool '{expected_tool_name}' was not called.")

    def _do_tool_call_request(
        self,
        api_url: str,
        api_key: str,
        request_body: dict,
        request_timeout: int,
        expected_tool_name: str,
    ) -> tuple[bool, str, dict, int, int]:
        import httpx

        if Base.request_stopped():
            return True, "STOPPED", {}, 0, 0

        auth_headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        }

        with httpx.Client(timeout=request_timeout) as http_client:
            resp = http_client.post(api_url, json=request_body, headers=auth_headers)

            if not Base.is_task_session_active():
                return True, "STOPPED", {}, 0, 0

            if resp.status_code != 200:
                raise Exception(f"HTTP {resp.status_code}: {resp.text}")

            response_json = resp.json()

        response_think, tool_payload = self._parse_tool_call_response_json(response_json, expected_tool_name)
        prompt_tokens = response_json.get("usage", {}).get("prompt_tokens", 0)
        completion_tokens = response_json.get("usage", {}).get("completion_tokens", 0)
        return False, response_think, tool_payload, int(prompt_tokens), int(completion_tokens)

    # 发起请求
    def request_openai(self, messages, system_prompt, platform_config) -> tuple[bool, str, str, int, int]:
        if Base.request_stopped():
            return True, "STOPPED", "Task stopped by user", 0, 0

        try:
            # 获取具体配置
            model_name = platform_config.get("model_name")
            request_timeout = platform_config.get("request_timeout", 60)
            temperature = platform_config.get("temperature", 1.0)
            top_p = platform_config.get("top_p", 1.0)
            presence_penalty = platform_config.get("presence_penalty", 0)
            frequency_penalty = platform_config.get("frequency_penalty", 0)
            extra_body = platform_config.get("extra_body", {})
            think_switch = platform_config.get("think_switch")
            think_depth = platform_config.get("think_depth")
            enable_stream = platform_config.get("enable_stream_api", True)
            use_sdk = is_openai_sdk_mode(platform_config)
            is_deepseek = self._is_deepseek_request(platform_config, model_name)

            # 插入系统消息
            if system_prompt:
                messages.insert(0, {"role": "system", "content": system_prompt})

            # The HTTPX path does not need the optional OpenAI SDK. Creating the
            # client eagerly made cloud video translation fail in the isolated
            # media runtime even when SDK mode was disabled.
            client = LLMClientFactory().get_openai_client(platform_config) if use_sdk else None

            # 针对ds模型的特殊处理
            if model_name and 'deepseek' in model_name.lower():
                if messages and isinstance(messages[-1], dict) and messages[-1].get('role') != 'user':
                    messages = messages[:-1]

            # 构建请求体
            request_body = {
                "model": model_name,
                "messages": messages,
            }

            self._merge_extra_body(
                request_body,
                extra_body,
                nested=is_deepseek and use_sdk,
            )

            output_limit = platform_config.get("max_output_tokens")
            if output_limit is not None:
                request_body["max_tokens"] = output_limit

            if temperature != 1:
                request_body["temperature"] = temperature
            if top_p != 1:
                request_body["top_p"] = top_p
            if presence_penalty != 0:
                request_body["presence_penalty"] = presence_penalty
            if frequency_penalty != 0:
                request_body["frequency_penalty"] = frequency_penalty
            if think_switch and not is_deepseek:
                request_body["reasoning_effort"] = think_depth
            if is_deepseek:
                self._apply_deepseek_compatibility(request_body, platform_config)

            if platform_config.get("runtime_overrides"):
                from ModuleFolders.Infrastructure.TaskConfig.RuntimeOverrides import apply_openai_runtime_request
                apply_openai_runtime_request(request_body, platform_config)

            ModelConfigHelper.apply_openai_model_parameters(request_body, platform_config)

            if use_sdk:
                api_url = platform_config.get("api_url", "")
                stream_status = self._get_stream_support_status(api_url, model_name) if enable_stream else False
                use_stream = bool(enable_stream and stream_status is not False)
                try:
                    result = self._do_request_sdk(client, request_body, request_timeout, use_stream)
                except Exception as stream_error:
                    if "_attempt_diagnostic" in platform_config or not use_stream or not self._is_stream_unsupported_error(stream_error):
                        raise
                    result = self._do_request_sdk(client, request_body, request_timeout, False)
                    if not result[0]:
                        self._remember_sdk_stream_support(api_url, model_name, False)
                    return result
                if use_stream and stream_status is None and not result[0]:
                    self._remember_sdk_stream_support(api_url, model_name, True)
                return result
            else:
                # ===== 原生 HTTPX 模式 =====
                api_url = platform_config.get("api_url").rstrip('/')
                if platform_config.get("auto_complete", False) and not api_url.endswith('/chat/completions'):
                    api_url = f"{api_url}/chat/completions"
                api_key = platform_config.get("api_key")

                # 智能流式判断逻辑
                if enable_stream:
                    stream_status = self._get_stream_support_status(api_url, model_name)

                    if stream_status is True:
                        return self._do_request(api_url, api_key, request_body, request_timeout, True)
                    elif stream_status is False:
                        return self._do_request(api_url, api_key, request_body, request_timeout, False)
                    else:
                        try:
                            result = self._do_request(api_url, api_key, request_body.copy(), request_timeout, True)
                            if not Base.is_task_session_active():
                                return True, "STOPPED", "Task stopped by user", 0, 0
                            self._set_stream_support_status(api_url, model_name, True)
                            return result
                        except Exception as stream_error:
                            if "_attempt_diagnostic" in platform_config:
                                raise
                            error_str = str(stream_error).lower()
                            stream_error_keywords = ["stream", "unsupported", "not supported", "invalid"]
                            if any(k in error_str for k in stream_error_keywords):
                                try:
                                    result = self._do_request(api_url, api_key, request_body.copy(), request_timeout, False)
                                    if not Base.is_task_session_active():
                                        return True, "STOPPED", "Task stopped by user", 0, 0
                                    self._set_stream_support_status(api_url, model_name, False)
                                    self.debug(f"API不支持流式，已标记并切换到非流式模式: {api_url}")
                                    return result
                                except Exception as non_stream_error:
                                    raise non_stream_error
                            else:
                                raise stream_error
                else:
                    return self._do_request(api_url, api_key, request_body, request_timeout, False)

        except Exception as e:
            if Base.request_stopped():
                return True, "STOPPED", "Task stopped by user", 0, 0

            error_str = str(e)
            diagnostic = platform_config.get("_attempt_diagnostic")
            if isinstance(diagnostic, dict):
                diagnostic.update(_request_failure(e))
            error_type_enum, reason = ErrorClassifier.classify(error_str)

            # 根据错误分类决定处理策略
            if error_type_enum == ErrorType.HARD_ERROR:
                error_type = "HARD_ERROR"
                # 检查是否为缓存相关错误，更新 Provider 指纹
                api_url = platform_config.get("api_url", "")
                if ErrorClassifier.is_cache_related_error(error_str):
                    fingerprint = ProviderFingerprint()
                    fingerprint.mark_cache_unsupported(api_url, error_str)
            elif error_type_enum == ErrorType.SOFT_ERROR:
                error_type = "SOFT_ERROR"
            else:
                error_type = "UNKNOWN_ERROR"

            if not Base.request_stopped():
                api_url = platform_config.get("api_url", "Unknown URL")
                model_name = platform_config.get("model_name", "Unknown Model")
                self.error(f"Request error ({error_type}) [URL: {api_url}, Model: {model_name}] ... {e}",
                          e if self.is_debug() else None)

            return True, error_type, str(e), 0, 0

    def request_openai_tool_call(
        self,
        messages,
        system_prompt,
        platform_config,
        tools: list[dict],
        tool_name: str,
    ) -> tuple[bool, str, dict | str, int, int]:
        if Base.request_stopped():
            return True, "STOPPED", "Task stopped by user", 0, 0

        try:
            model_name = platform_config.get("model_name")
            request_timeout = platform_config.get("request_timeout", 60)
            temperature = platform_config.get("temperature", 1.0)
            top_p = platform_config.get("top_p", 1.0)
            presence_penalty = platform_config.get("presence_penalty", 0)
            frequency_penalty = platform_config.get("frequency_penalty", 0)
            extra_body = platform_config.get("extra_body", {})
            think_switch = platform_config.get("think_switch")
            think_depth = platform_config.get("think_depth")
            use_sdk = is_openai_sdk_mode(platform_config)
            is_deepseek = self._is_deepseek_request(platform_config, model_name)

            if system_prompt:
                messages = [{"role": "system", "content": system_prompt}] + list(messages)
            else:
                messages = list(messages)

            if model_name and "deepseek" in model_name.lower():
                if messages and isinstance(messages[-1], dict) and messages[-1].get("role") != "user":
                    messages = messages[:-1]

            request_body = {
                "model": model_name,
                "messages": messages,
                "tools": tools,
                "tool_choice": {"type": "function", "function": {"name": tool_name}},
            }

            self._merge_extra_body(
                request_body,
                extra_body,
                nested=is_deepseek and use_sdk,
            )

            output_limit = platform_config.get("max_output_tokens")
            if output_limit is not None:
                request_body["max_tokens"] = output_limit

            if temperature != 1:
                request_body["temperature"] = temperature
            if top_p != 1:
                request_body["top_p"] = top_p
            if presence_penalty != 0:
                request_body["presence_penalty"] = presence_penalty
            if frequency_penalty != 0:
                request_body["frequency_penalty"] = frequency_penalty
            if think_switch and not is_deepseek:
                request_body["reasoning_effort"] = think_depth
            if is_deepseek:
                self._apply_deepseek_compatibility(request_body, platform_config, tool_mode=True)

            if platform_config.get("runtime_overrides"):
                from ModuleFolders.Infrastructure.TaskConfig.RuntimeOverrides import apply_openai_runtime_request
                apply_openai_runtime_request(request_body, platform_config)

            ModelConfigHelper.apply_openai_model_parameters(request_body, platform_config, tool_mode=True)

            if use_sdk and not is_deepseek:
                client = LLMClientFactory().get_openai_client(platform_config)
                response = client.chat.completions.create(
                    timeout=request_timeout,
                    **request_body,
                )
                if not Base.is_task_session_active():
                    return True, "STOPPED", "Task stopped by user", 0, 0

                response_think, tool_payload = self._parse_tool_call_response_sdk(response, tool_name)
                prompt_tokens = response.usage.prompt_tokens if response.usage else 0
                completion_tokens = response.usage.completion_tokens if response.usage else 0
                return False, response_think, tool_payload, int(prompt_tokens), int(completion_tokens)

            api_url = platform_config.get("api_url").rstrip("/")
            if platform_config.get("auto_complete", False) and not api_url.endswith("/chat/completions"):
                api_url = f"{api_url}/chat/completions"
            api_key = platform_config.get("api_key")
            return self._do_tool_call_request(api_url, api_key, request_body, request_timeout, tool_name)

        except Exception as e:
            if Base.request_stopped():
                return True, "STOPPED", "Task stopped by user", 0, 0

            error_str = str(e)
            error_type_enum, _ = ErrorClassifier.classify(error_str)
            if error_type_enum == ErrorType.HARD_ERROR:
                error_type = "API_FAIL"
            elif error_type_enum == ErrorType.SOFT_ERROR:
                error_type = "API_FAIL"
            else:
                error_type = "TOOL_CALL_FAIL"

            if not Base.request_stopped():
                api_url = platform_config.get("api_url", "Unknown URL")
                model_name = platform_config.get("model_name", "Unknown Model")
                self.error(
                    f"Tool-call request error ({error_type}) [URL: {api_url}, Model: {model_name}] ... {e}",
                    e if self.is_debug() else None,
                )

            return True, error_type, str(e), 0, 0
