"""Settings from the environment.

The API and the web app apply the same rules in packages/core/src/env.ts. tests/env-cases.json is run against both, so
change them together. In development `scripts/with-env.mjs` loads v2/.env before this service starts.
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass

POSTGRES_URL = re.compile(r"postgres(ql)?://\S+")
HTTP_URL = re.compile(r"https?://\S+")
POSITIVE_INTEGER = re.compile(r"[1-9][0-9]*")
# Plain http on this machine. Nothing may stand between the host and the port or path, such as user@ before it.
LOCAL_HTTP_URL = re.compile(r"http://(localhost|127\.0\.0\.1)(:\d+)?(/[^\s@\\]*)?")
ORCHESTRATOR_TOKEN_LENGTH = 32


class EnvError(Exception):
    """Lists every problem at once. Names variables but never includes their values."""

    def __init__(self, problems: list[str]) -> None:
        self.problems = problems
        lines = [
            "Invalid environment:",
            *(f"  - {problem}" for problem in problems),
            "Set these in the environment or in v2/.env (start from v2/.env.example).",
        ]
        super().__init__("\n".join(lines))


@dataclass(frozen=True)
class AiSettings:
    base_url: str
    api_key: str
    chat_model: str
    embedding_model: str | None
    context_window: int | None


@dataclass(frozen=True)
class Config:
    database_url: str
    orchestrator_token: str
    api_url: str
    ai: AiSettings | None
    not_configured: tuple[str, ...]
    """The optional features that are switched off because their variables are not set."""
    gate_policy_file: str | None = None
    """Changes the default policy of the quality gates (app/gates/policy.py)."""


class _Reader:
    def __init__(self, env: Mapping[str, str]) -> None:
        self._env = env
        self.problems: list[str] = []

    def optional(self, name: str) -> str | None:
        """The value, or None when it is missing or blank."""
        return self._env.get(name, "").strip() or None

    def required(self, name: str) -> str:
        value = self.optional(name)
        if value is None:
            self.problems.append(f"{name} is required.")
        return value or ""

    def url(self, name: str, fallback: str) -> str:
        value = self.optional(name) or fallback
        if not HTTP_URL.fullmatch(value):
            self.problems.append(f"{name} must start with http:// or https://.")
        return value

    def group(self, label: str, names: tuple[str, ...]) -> list[str] | None:
        """Values that only work together: all of them, or None when none is set."""
        values = [self.optional(name) for name in names]
        if not any(values):
            return None
        for name, value in zip(names, values, strict=True):
            if value is None:
                self.problems.append(f"{name} is required because {label} is partly configured.")
        return [value or "" for value in values]


def _check_token_strength(reader: _Reader, token: str) -> None:
    """The token is all that protects the orchestrator, so production does not start with one that can be guessed."""
    if token and reader.optional("NODE_ENV") == "production" and len(token) < ORCHESTRATOR_TOKEN_LENGTH:
        reader.problems.append(
            f"ORCHESTRATOR_TOKEN must be at least {ORCHESTRATOR_TOKEN_LENGTH} characters in production"
            " (openssl rand -base64 32)."
        )


def _check_dev_mode(reader: _Reader, web_url: str) -> None:
    """Dev mode signs people in without a provider, so it only starts on a developer's own machine (ADR 0006)."""
    if reader.optional("AUTH_MODE") != "dev":
        return
    if reader.optional("NODE_ENV") not in ("development", "test"):
        reader.problems.append("AUTH_MODE=dev needs NODE_ENV to be development or test.")
    if not LOCAL_HTTP_URL.fullmatch(web_url):
        reader.problems.append("AUTH_MODE=dev needs WEB_URL to be http://localhost or http://127.0.0.1.")


def _read_ai(reader: _Reader) -> AiSettings | None:
    values = reader.group("AI", ("AI_BASE_URL", "AI_API_KEY", "AI_CHAT_MODEL"))
    if values is None:
        return None
    base_url, api_key, chat_model = values
    if base_url and not HTTP_URL.fullmatch(base_url):
        reader.problems.append("AI_BASE_URL must start with http:// or https://.")
    context_window = reader.optional("AI_CONTEXT_WINDOW")
    if context_window is not None and not POSITIVE_INTEGER.fullmatch(context_window):
        reader.problems.append("AI_CONTEXT_WINDOW must be a positive whole number.")
        context_window = None
    return AiSettings(
        base_url=base_url,
        api_key=api_key,
        chat_model=chat_model,
        embedding_model=reader.optional("AI_EMBEDDING_MODEL"),
        context_window=int(context_window) if context_window else None,
    )


def load_config(env: Mapping[str, str]) -> Config:
    """Settings of the orchestrator. Raises an EnvError when they are not usable."""
    reader = _Reader(env)
    database_url = reader.required("DATABASE_URL")
    if database_url and not POSTGRES_URL.fullmatch(database_url):
        reader.problems.append("DATABASE_URL must start with postgres://.")
    orchestrator_token = reader.required("ORCHESTRATOR_TOKEN")
    _check_token_strength(reader, orchestrator_token)
    if (reader.optional("AUTH_MODE") or "oauth") not in ("dev", "oauth"):
        reader.problems.append("AUTH_MODE must be dev or oauth.")
    api_url = reader.url("API_URL", "http://127.0.0.1:4000")
    web_url = reader.url("WEB_URL", "http://localhost:3000")
    reader.url("ORCHESTRATOR_URL", "http://127.0.0.1:4100")

    features = {
        "web sessions": reader.optional("AUTH_SESSION_SECRET"),
        "Google sign-in": reader.group("Google sign-in", ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET")),
        "GitHub sign-in": reader.group("GitHub sign-in", ("GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET")),
        "GitHub App": reader.group("the GitHub App", ("GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY")),
        "GitHub webhooks": reader.optional("GITHUB_WEBHOOK_SECRET"),
        "AI": (ai := _read_ai(reader)),
        "repo vault": reader.optional("REPO_CREDENTIAL_KEY"),
    }
    _check_dev_mode(reader, web_url)
    if reader.problems:
        raise EnvError(reader.problems)
    return Config(
        database_url=database_url,
        orchestrator_token=orchestrator_token,
        api_url=api_url,
        ai=ai,
        not_configured=tuple(name for name, value in features.items() if value is None),
        gate_policy_file=reader.optional("GATE_POLICY_FILE"),
    )
