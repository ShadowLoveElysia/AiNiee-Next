import time
import threading
import hashlib
import os
from urllib.parse import urlsplit, urlunsplit


class RequestLimiter:

    def __init__(self, *, shared: bool | None = None) -> None:
        # TPM相关参数
        self.max_tokens = 0  # 令牌桶最大容量
        self.remaining_tokens = 0  # 令牌桶剩余容量
        self.tokens_rate = 0  # 令牌每秒的恢复速率
        self.last_time = time.time()  # 上次记录时间

        # RPM相关参数 (Token Bucket)
        self.rpm_max_tokens = 0
        self.rpm_remaining_tokens = 0
        self.rpm_fill_rate = 0
        self.last_rpm_time = time.time()
        
        self.lock = threading.Lock()
        self._shared = bool(os.environ.get("AINIEE_BATCH_CHILD_ID")) if shared is None else shared
        self._quota_key = "batch-default"
        self._shared_limits = {}

    def bind_configuration(self, config) -> None:
        if not self._shared:
            return
        platform = getattr(config, "target_platform", "")
        settings = getattr(config, "platforms", {}).get(platform, {})
        endpoint = str(getattr(config, "base_url", "") or settings.get("api_url", "")).strip().rstrip("/")
        parsed = urlsplit(endpoint)
        host = (parsed.hostname or "").lower()
        port = parsed.port
        if port and not ((parsed.scheme.lower() == "https" and port == 443) or (parsed.scheme.lower() == "http" and port == 80)):
            host += f":{port}"
        identity = urlunsplit((parsed.scheme.lower(), host, parsed.path.rstrip("/"), parsed.query, ""))
        self._quota_key = hashlib.sha256(identity.encode("utf-8")).hexdigest()

    def _shared_call(self, operation: str, tokens: int = 0) -> dict:
        from ModuleFolders.Service.BatchTask.client import rpc

        return rpc({"kind": "limit", "payload": {
            "operation": operation, "quota_key": self._quota_key,
            "tokens": max(0, int(tokens)), "limits": self._shared_limits,
        }})

    # 设置限制器的参数
    def set_limit(self, tpm_limit: int, rpm_limit: int, enable_rate_limit: bool = False,
                  custom_rpm: int = 0, custom_tpm: int = 0) -> None:
        if self._shared:
            self._shared_limits = {
                "tpm_limit": tpm_limit, "rpm_limit": rpm_limit,
                "enable_rate_limit": enable_rate_limit,
                "custom_rpm": custom_rpm, "custom_tpm": custom_tpm,
            }
            self._shared_call("configure")
            return
        # 如果启用了自定义速率限制，使用用户设置的值
        if enable_rate_limit:
            if custom_rpm > 0:
                rpm_limit = custom_rpm
            if custom_tpm > 0:
                tpm_limit = custom_tpm

        # 设置限制器的TPM参数
        self.max_tokens = 32000  # 令牌桶最大容量
        self.tokens_rate = tpm_limit / 60  # 令牌每秒的恢复速率
        self.remaining_tokens = 32000  # 令牌桶剩余容量

        # 设置限制器的RPM参数
        self.rpm_fill_rate = rpm_limit / 60
        # 允许一定的突发请求 (例如允许 10 秒量的突发，最小 5 个)
        self.rpm_max_tokens = max(5, int(rpm_limit / 6))
        self.rpm_remaining_tokens = self.rpm_max_tokens
        self.last_rpm_time = time.time()

    def rpm_limiter(self) -> bool:
        if self._shared:
            return bool(self._shared_call("rpm").get("allowed"))
        now = time.time()
        # 计算恢复的令牌
        delta = now - self.last_rpm_time
        tokens_to_add = delta * self.rpm_fill_rate
        
        # 更新令牌桶
        self.rpm_remaining_tokens = min(self.rpm_max_tokens, self.rpm_remaining_tokens + tokens_to_add)
        self.last_rpm_time = now

        if self.rpm_remaining_tokens >= 1.0:
            self.rpm_remaining_tokens -= 1.0
            return True
        else:
            return False

    def tpm_limiter(self, tokens: int) -> bool:
        if self._shared:
            return bool(self._shared_call("tpm", tokens).get("allowed"))
        now = time.time()  # 获取现在的时间
        tokens_to_add = (now - self.last_time) * self.tokens_rate  # 现在时间减去上一次记录的时间，乘以恢复速率，得出这段时间恢复的tokens数量
        self.remaining_tokens = min(self.max_tokens, self.remaining_tokens + tokens_to_add)  # 计算新的剩余容量，与最大容量比较，谁小取谁值，避免发送信息超过最大容量
        self.last_time = now  # 改变上次记录时间

        # 检查是否超过模型最大输入限制
        if tokens >= self.max_tokens:
            print("[Warning INFO] 该次任务的文本总tokens量已经超过最大输入限制(3w tokens)，请检查原文文件是否有问题或者文本切分量设置过大！！！")
            print("[Warning INFO] 该次任务将进行拆分处理，并进入下一轮任务中....")
            return False

        # 检查是否超过余量
        elif tokens >= self.remaining_tokens:
            return False

        else:
            # print("[DEBUG] 数量足够，剩余tokens：", tokens,'\n' )
            return True

    def check_limiter(self, tokens: int) -> bool:
        if self._shared:
            return bool(self._shared_call("check", tokens).get("allowed"))
        # 只有 RPM 和 TPM 同时满足时才扣除，避免请求还没发出去就消耗 RPM 槽位。
        with self.lock:
            now = time.time()

            rpm_delta = now - self.last_rpm_time
            self.rpm_remaining_tokens = min(
                self.rpm_max_tokens,
                self.rpm_remaining_tokens + rpm_delta * self.rpm_fill_rate,
            )
            self.last_rpm_time = now

            tpm_delta = now - self.last_time
            self.remaining_tokens = min(
                self.max_tokens,
                self.remaining_tokens + tpm_delta * self.tokens_rate,
            )
            self.last_time = now

            if tokens >= self.max_tokens:
                print("[Warning INFO] 该次任务的文本总tokens量已经超过最大输入限制(3w tokens)，请检查原文文件是否有问题或者文本切分量设置过大！！！")
                print("[Warning INFO] 该次任务将进行拆分处理，并进入下一轮任务中....")
                return False

            if self.rpm_remaining_tokens < 1.0:
                return False

            if tokens >= self.remaining_tokens:
                return False

            self.rpm_remaining_tokens -= 1.0
            self.remaining_tokens -= tokens
            return True
