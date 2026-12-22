import logging
import time

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

logger = logging.getLogger(__name__)


class Base(DeclarativeBase):
    pass


def make_engine(url: str) -> Engine:
    kwargs: dict = {"pool_pre_ping": True, "future": True}
    if url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False}
        if url in ("sqlite://", "sqlite:///:memory:"):
            from sqlalchemy.pool import StaticPool

            kwargs["poolclass"] = StaticPool
    return create_engine(url, **kwargs)


def make_session_factory(engine: Engine) -> sessionmaker:
    return sessionmaker(bind=engine, expire_on_commit=False, future=True)


def init_db(engine: Engine, attempts: int = 30, delay: float = 2.0) -> None:
    """Create tables, waiting for the database to accept connections."""
    from . import models  # noqa: F401  (register mappers)

    for attempt in range(1, attempts + 1):
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            Base.metadata.create_all(engine)
            migrate(engine)
            return
        except Exception as exc:  # pragma: no cover - depends on infra timing
            if attempt == attempts:
                raise
            logger.warning("Database not ready (%s/%s): %s", attempt, attempts, exc)
            time.sleep(delay)


# Columns added after v1.0. create_all() creates missing tables but never alters existing
# ones, so databases created by v1.0 get these columns added here (PostgreSQL and SQLite).
ADDED_COLUMNS = {
    "replay_runs": {
        "scenario_source": "VARCHAR(16)",
        "scenario_snapshot": "JSON",
    },
}


def migrate(engine: Engine) -> list[str]:
    from sqlalchemy import inspect

    applied = []
    inspector = inspect(engine)
    with engine.begin() as conn:
        for table, columns in ADDED_COLUMNS.items():
            if not inspector.has_table(table):
                continue
            existing = {c["name"] for c in inspector.get_columns(table)}
            for name, ddl in columns.items():
                if name not in existing:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))
                    applied.append(f"{table}.{name}")
    if applied:
        logger.info("Database migrated: added %s", ", ".join(applied))
    return applied
