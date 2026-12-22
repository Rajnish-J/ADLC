"""The async SQLAlchemy engine (psycopg 3). One per process, created when the app starts. It connects on first use."""

from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

_engine: AsyncEngine | None = None


def sqlalchemy_url(database_url: str) -> str:
    """DATABASE_URL (postgres:// or postgresql://) with the psycopg driver that SQLAlchemy needs."""
    _, rest = database_url.split("://", 1)
    return f"postgresql+psycopg://{rest}"


def init_engine(database_url: str) -> AsyncEngine:
    global _engine
    _engine = create_async_engine(sqlalchemy_url(database_url), pool_size=10, max_overflow=5, pool_pre_ping=True)
    return _engine


def get_engine() -> AsyncEngine:
    if _engine is None:
        raise RuntimeError("The database engine is not initialised.")
    return _engine


async def dispose_engine() -> None:
    global _engine
    if _engine is not None:
        await _engine.dispose()
        _engine = None
