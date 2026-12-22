"""The FastAPI application.

`/health` is open. Every other route goes on a router from `gateway_router()`, which only answers requests that carry
the shared token and the user's id (app/security.py).
"""

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.responses import JSONResponse

from app import SERVICE_NAME
from app.config import Config, load_config
from app.db.engine import dispose_engine, init_engine
from app.errors import HttpError
from app.security import require_gateway


def gateway_router() -> APIRouter:
    """A router whose routes only answer the gateway."""
    return APIRouter(dependencies=[Depends(require_gateway)])


def create_app(config: Config | None = None) -> FastAPI:
    """The app. Without a config, it reads the environment when it starts, as `python -m app` does."""

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        settings = app.state.config = config or load_config(os.environ)
        init_engine(settings.database_url)
        try:
            yield
        finally:
            await dispose_engine()

    app = FastAPI(title=SERVICE_NAME, lifespan=lifespan)
    app.state.config = config

    @app.exception_handler(HttpError)
    async def http_error(_request: Request, error: HttpError) -> JSONResponse:
        return JSONResponse(status_code=error.status, content=error.body())

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ok", "service": SERVICE_NAME}

    return app
