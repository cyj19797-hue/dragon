import json
import os
from collections import deque
from datetime import UTC, datetime
from math import ceil
from secrets import compare_digest
from time import monotonic


class AccessControl:
    def __init__(self, expirations: dict[str, datetime]):
        self.expirations = expirations
        self.calls = {token: deque() for token in expirations}

    @classmethod
    def from_env(cls):
        try:
            entries = json.loads(os.environ.get("IEOON_TOKENS", "{}"))
            expirations = {}
            for token, value in entries.items():
                if len(token) < 32 or not token.isascii() or any(c.isspace() for c in token):
                    raise ValueError
                expiry = datetime.fromisoformat(value)
                if expiry.utcoffset() is None:
                    raise ValueError
                expirations[token] = expiry
        except (AttributeError, TypeError, ValueError):
            raise RuntimeError("IEOON_TOKENS must map access tokens to ISO 8601 expirations") from None
        return cls(expirations)

    def authenticate(self, presented: str) -> str | None:
        if not presented.isascii():
            return None
        now = datetime.now(UTC)
        for token, expiry in self.expirations.items():
            if compare_digest(token, presented) and now < expiry:
                return token
        return None

    def retry_after(self, token: str) -> int | None:
        now = monotonic()
        calls = self.calls[token]
        while calls and calls[0] <= now - 60:
            calls.popleft()
        if len(calls) >= 10:
            return ceil(calls[0] + 60 - now)
        calls.append(now)
        return None
