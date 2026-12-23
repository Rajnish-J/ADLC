# The orchestrator image. Build from this folder: `docker build -t adlc-orchestrator v2/services/orchestrator`.
# Run it with DATABASE_URL and ORCHESTRATOR_TOKEN set; it listens on port 4100.
FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /bin/

WORKDIR /srv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never PYTHONUNBUFFERED=1

# Dependencies first, so a code change does not reinstall them.
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project

COPY app ./app
ENV PATH="/srv/.venv/bin:$PATH"

RUN useradd --system --uid 10001 orchestrator
USER orchestrator

EXPOSE 4100
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:4100/health', timeout=2)"]
CMD ["python", "-m", "app", "--host", "0.0.0.0"]
