"""Where runs wait: LangGraph's checkpoints in Postgres, and the locks that tell which runs are being worked on.

LangGraph owns the tables in the schema `orchestrator` and creates them itself. Its saver has no setting for a schema,
so its connections have a search_path of their own, and nothing else may use them.
"""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import psycopg
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer
from psycopg.rows import DictRow, dict_row
from psycopg_pool import AsyncConnectionPool, PoolTimeout

from app.errors import unavailable

SCHEMA = "orchestrator"
SETUP_LOCK = "orchestrator.checkpoint_setup"
LOCK_TIMEOUT_SECONDS = 10.0
"""How long a request waits for a run that something else is working on."""

SaverPool = AsyncConnectionPool[psycopg.AsyncConnection[DictRow]]
LockPool = AsyncConnectionPool[psycopg.AsyncConnection[tuple[object, ...]]]


def saver_pool(database_url: str) -> SaverPool:
    """Not open yet. The saver needs these settings, and does not make them itself when it is given a pool."""
    return AsyncConnectionPool(
        database_url,
        min_size=1,
        max_size=10,
        open=False,
        name="checkpoints",
        check=AsyncConnectionPool.check_connection,
        kwargs={
            "autocommit": True,
            "prepare_threshold": 0,
            "row_factory": dict_row,
            "options": f"-c search_path={SCHEMA}",
        },
    )


async def create_saver(database_url: str, pool: SaverPool) -> AsyncPostgresSaver:
    """Opens the pool and gives the saver, with its tables created or brought up to date."""
    # Strict: a checkpoint can only hold plain values, so what is in the database can never run code when it is loaded.
    saver = AsyncPostgresSaver(pool, serde=JsonPlusSerializer(allowed_msgpack_modules=None))
    # setup() takes no lock itself, and two replicas can start together. Closing the connection frees the lock.
    async with await psycopg.AsyncConnection.connect(database_url, autocommit=True) as connection:
        await connection.execute("SELECT pg_advisory_lock(hashtextextended(%s, 0))", (SETUP_LOCK,))
        await pool.open(wait=True)
        await saver.setup()
    return saver


class Locks:
    """One holder for each name, in all processes.

    Postgres frees a lock when the connection of its holder is gone. So a run that says it is being worked on, but whose
    lock is free, belongs to a process that died. The connections are apart from those of the saver: a holder needs the
    saver, and must never wait for a connection that another holder has.
    """

    def __init__(self, database_url: str) -> None:
        self.pool: LockPool = AsyncConnectionPool(
            database_url,
            min_size=1,
            max_size=20,
            open=False,
            name="run-locks",
            check=AsyncConnectionPool.check_connection,
            kwargs={"autocommit": True},
        )

    @asynccontextmanager
    async def hold(self, name: str, seconds: float = LOCK_TIMEOUT_SECONDS) -> AsyncIterator[None]:
        """Waits for the lock. Answers 503 when it takes too long."""
        try:
            async with asyncio.timeout(seconds):
                connection = await self._connection("SELECT true FROM pg_advisory_lock(hashtextextended(%s, 0))", name)
        except (TimeoutError, PoolTimeout):
            raise unavailable("run_busy", "The run is busy. Try again in a moment.") from None
        assert connection is not None
        async with self._held(connection):
            yield

    @asynccontextmanager
    async def try_hold(self, name: str) -> AsyncIterator[bool]:
        """Whether the lock was free. It is held inside the block if it was."""
        connection = await self._connection("SELECT pg_try_advisory_lock(hashtextextended(%s, 0))", name)
        if connection is None:
            yield False
            return
        async with self._held(connection):
            yield True

    async def _connection(self, query: str, name: str) -> psycopg.AsyncConnection[tuple[object, ...]] | None:
        """A connection that has the lock, or None when the query did not get it."""
        connection = await self.pool.getconn()
        got = False
        try:
            row = await (await connection.execute(query, (name,))).fetchone()
            got = row is not None and row[0] is True
        except BaseException:
            # It may have the lock after all. Closed, it cannot keep it.
            await connection.close()
            raise
        finally:
            if not got:
                await self.pool.putconn(connection)
        return connection if got else None

    @asynccontextmanager
    async def _held(self, connection: psycopg.AsyncConnection[tuple[object, ...]]) -> AsyncIterator[None]:
        try:
            yield
        finally:
            try:
                await connection.execute("SELECT pg_advisory_unlock_all()")
            except BaseException:
                await connection.close()
                raise
            finally:
                await self.pool.putconn(connection)
