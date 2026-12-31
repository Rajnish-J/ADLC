"""Who is calling. Only the gateway (apps/api) may call this service: it signs the user in, then forwards the request
with the shared token and the user's id. The catalog routes look the user up and check the permission again
(app/catalog/access.py); for runs, the gateway's check is the only one.
"""

import hmac
import uuid
from dataclasses import dataclass

from fastapi import APIRouter, Depends, Request

from app.config import Config
from app.errors import unauthorized

TOKEN_HEADER = "x-adlc-internal-token"
USER_HEADER = "x-adlc-user-id"


@dataclass(frozen=True)
class Caller:
    user_id: str


def require_service(request: Request) -> None:
    """FastAPI dependency for what the gateway asks for on its own, without a signed-in user."""
    config: Config = request.app.state.config
    sent = request.headers.get(TOKEN_HEADER, "")
    if not hmac.compare_digest(sent.encode(), config.orchestrator_token.encode()):
        raise unauthorized("This service only answers the platform gateway.")


def require_gateway(request: Request) -> Caller:
    """FastAPI dependency for every route the gateway calls for a person."""
    require_service(request)
    user_id = request.headers.get(USER_HEADER, "")
    try:
        return Caller(user_id=str(uuid.UUID(user_id)))
    except ValueError:
        raise unauthorized() from None


def gateway_router() -> APIRouter:
    """A router whose routes only answer the gateway."""
    return APIRouter(dependencies=[Depends(require_gateway)])


def service_router() -> APIRouter:
    """A router whose routes the gateway calls without a user."""
    return APIRouter(dependencies=[Depends(require_service)])
