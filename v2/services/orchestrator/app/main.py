"""The FastAPI application. Only the health check exists; the service skeleton task (#27) adds the rest."""

from fastapi import FastAPI

from app import SERVICE_NAME


def create_app() -> FastAPI:
    app = FastAPI(title=SERVICE_NAME)

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ok", "service": SERVICE_NAME}

    return app
