"""The FastAPI application.

`/health` is open. Every other route goes on a router from `gateway_router()`, which only answers requests that carry
the shared token and the user's id (app/security.py). The one exception, `service_router()`, needs the token alone.
"""

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app import SERVICE_NAME
from app.catalog.routes import import_router as catalog_import_routes
from app.catalog.routes import router as catalog_routes
from app.config import Config, load_config
from app.db.engine import dispose_engine, init_engine
from app.diagnosis.routes import router as diagnosis_routes
from app.errors import HttpError
from app.harness.routes import router as harness_routes
from app.runs.routes import router as run_routes
from app.runs.runtime import Runtime
from app.security import gateway_router

__all__ = ["create_app", "gateway_router"]


def create_app(config: Config | None = None) -> FastAPI:
    """The app. Without a config, it reads the environment when it starts, as `python -m app` does."""

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        settings = app.state.config = config or load_config(os.environ)
        init_engine(settings.database_url)
        runtime = app.state.runtime = Runtime(settings)
        runtime.start()
        try:
            yield
        finally:
            await runtime.stop()
            await dispose_engine()

    # FastAPI's own pages would describe every route to anyone who reaches the port, without the token.
    app = FastAPI(title=SERVICE_NAME, lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.config = config

    @app.exception_handler(HttpError)
    async def http_error(_request: Request, error: HttpError) -> JSONResponse:
        return JSONResponse(status_code=error.status, content=error.body())

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_request: Request, error: RequestValidationError) -> JSONResponse:
        # The gateway's body for a request that does not fit, without the values that were sent.
        details = [{"path": ".".join(map(str, item["loc"][1:])), "message": item["msg"]} for item in error.errors()]
        body = HttpError(400, "invalid_request", "The request is not valid.", details).body()
        return JSONResponse(status_code=400, content=body)

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ok", "service": SERVICE_NAME}

    app.include_router(catalog_routes)
    app.include_router(catalog_import_routes)
    app.include_router(run_routes)
    app.include_router(harness_routes)
    app.include_router(diagnosis_routes)
    return app
