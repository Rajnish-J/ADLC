"""HTTP errors in the gateway's envelope: `{error, message, details}`.

The gateway turns them back into its own errors with the same status, code and message.
"""

from typing import Any


class HttpError(Exception):
    def __init__(self, status: int, code: str, message: str, details: Any = None) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details

    def body(self) -> dict[str, Any]:
        out: dict[str, Any] = {"error": self.code, "message": self.message}
        if self.details is not None:
            out["details"] = self.details
        return out


def unauthorized(message: str = "Sign in required.") -> HttpError:
    return HttpError(401, "unauthorized", message)


def not_found(message: str) -> HttpError:
    return HttpError(404, "not_found", message)


def conflict(code: str, message: str, details: Any = None) -> HttpError:
    return HttpError(409, code, message, details)


def unavailable(code: str, message: str) -> HttpError:
    return HttpError(503, code, message)
