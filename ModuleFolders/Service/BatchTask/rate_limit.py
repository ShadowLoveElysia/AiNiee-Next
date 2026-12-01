"""One original token bucket per endpoint, owned by the batch scheduler."""
from __future__ import annotations

import threading


class SharedBatchLimiter:
    def __init__(self):
        self._lock = threading.RLock()
        self._groups: dict[str, tuple[object, tuple[int, int]]] = {}

    @staticmethod
    def _limits(payload: dict) -> tuple[int, int]:
        settings = payload.get("limits", {})
        tpm = max(0, int(settings.get("tpm_limit", 0)))
        rpm = max(0, int(settings.get("rpm_limit", 0)))
        if settings.get("enable_rate_limit"):
            tpm = max(0, int(settings.get("custom_tpm", 0))) or tpm
            rpm = max(0, int(settings.get("custom_rpm", 0))) or rpm
        return tpm, rpm

    def handle(self, payload: dict) -> dict:
        from ModuleFolders.Infrastructure.RequestLimiter.RequestLimiter import RequestLimiter

        key = str(payload.get("quota_key", ""))
        if not key or len(key) > 256:
            raise ValueError("Invalid shared quota identity")
        operation = payload.get("operation", "check")
        with self._lock:
            if key not in self._groups:
                limits = self._limits(payload)
                limiter = RequestLimiter(shared=False)
                limiter.set_limit(*limits)
                self._groups[key] = limiter, limits
            limiter, previous = self._groups[key]
            if operation == "configure":
                limits = self._limits(payload)
                strictest = tuple(min(old, new) for old, new in zip(previous, limits))
                if strictest != previous:
                    # Tightening a later book's quota must not refill the shared bucket.
                    with limiter.lock:
                        limiter.tokens_rate = strictest[0] / 60
                        limiter.rpm_fill_rate = strictest[1] / 60
                        limiter.rpm_max_tokens = max(5, int(strictest[1] / 6))
                        limiter.rpm_remaining_tokens = min(limiter.rpm_remaining_tokens, limiter.rpm_max_tokens)
                    self._groups[key] = limiter, strictest
                return {"configured": True}
            tokens = payload.get("tokens", 0)
            if isinstance(tokens, bool) or not isinstance(tokens, int) or tokens < 0:
                raise ValueError("Invalid token reservation")
            if operation == "check":
                return {"allowed": limiter.check_limiter(tokens)}
            if operation == "rpm":
                with limiter.lock:
                    return {"allowed": limiter.rpm_limiter()}
            if operation == "tpm":
                with limiter.lock:
                    return {"allowed": limiter.tpm_limiter(tokens)}
            raise ValueError("Unsupported shared limiter operation")
