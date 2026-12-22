import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class RunStatus:
    QUEUED = "queued"
    RUNNING = "running"
    REPRODUCED = "reproduced"
    NOT_REPRODUCED = "not_reproduced"
    PASSED = "passed"
    UNEXPECTED_ERROR = "unexpected_error"
    INFRA_ERROR = "infra_error"

    ACTIVE = (QUEUED, RUNNING)
    FINAL = (REPRODUCED, NOT_REPRODUCED, PASSED, UNEXPECTED_ERROR, INFRA_ERROR)
    ALL = ACTIVE + FINAL


class Run(Base):
    __tablename__ = "replay_runs"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=lambda: uuid.uuid4().hex)
    scenario_key: Mapped[str] = mapped_column(String(64), index=True)
    status: Mapped[str] = mapped_column(String(32), index=True, default=RunStatus.QUEUED)
    params: Mapped[dict] = mapped_column(JSON, default=dict)
    replay_of: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # "builtin" or "custom"; the snapshot freezes the scenario definition used for this run.
    scenario_source: Mapped[str | None] = mapped_column(String(16), nullable=True)
    scenario_snapshot: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    target_url: Mapped[str | None] = mapped_column(String(255), nullable=True)
    target_db: Mapped[str | None] = mapped_column(String(128), nullable=True)
    odoo_version: Mapped[str | None] = mapped_column(String(64), nullable=True)

    expected_error: Mapped[str | None] = mapped_column(String(128), nullable=True)
    error_type: Mapped[str | None] = mapped_column(String(255), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    traceback: Mapped[str | None] = mapped_column(Text, nullable=True)
    verdict_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    server_evidence: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)

    logs: Mapped[list["RunLog"]] = relationship(
        back_populates="run", cascade="all, delete-orphan", order_by="RunLog.id"
    )


class RunLog(Base):
    __tablename__ = "replay_run_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("replay_runs.id", ondelete="CASCADE"), index=True)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    level: Mapped[str] = mapped_column(String(16), default="INFO")
    source: Mapped[str] = mapped_column(String(32), default="engine")
    message: Mapped[str] = mapped_column(Text)

    run: Mapped[Run] = relationship(back_populates="logs")


class CustomScenario(Base):
    """A user-defined, declarative scenario: one registered operation type plus validated inputs."""

    __tablename__ = "custom_scenarios"

    id: Mapped[str] = mapped_column(String(16), primary_key=True, default=lambda: uuid.uuid4().hex[:12])
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(Text, default="")
    purpose: Mapped[str] = mapped_column(Text, default="")
    category: Mapped[str] = mapped_column(String(32))
    severity: Mapped[str] = mapped_column(String(16), default="medium")
    operation: Mapped[str] = mapped_column(String(48))
    config: Mapped[dict] = mapped_column(JSON, default=dict)
    expected_outcome: Mapped[str] = mapped_column(String(64))
    expected_message: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class RunAnalysis(Base):
    """A stored root-cause analysis of one run's evidence."""

    __tablename__ = "replay_run_analyses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("replay_runs.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    lang: Mapped[str] = mapped_column(String(8), default="en")
    mode: Mapped[str] = mapped_column(String(16))  # "ai" | "rules"
    provider: Mapped[str | None] = mapped_column(String(64), nullable=True)
    model: Mapped[str | None] = mapped_column(String(128), nullable=True)
    run_status: Mapped[str] = mapped_column(String(32))
    result: Mapped[dict] = mapped_column(JSON)
