from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class RunCreate(BaseModel):
    scenario_key: str = Field(min_length=1, max_length=64)
    params: dict[str, Any] = Field(default_factory=dict)


class RunSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    scenario_key: str
    scenario_title: str | None = None
    scenario_source: str | None = None
    status: str
    params: dict[str, Any]
    replay_of: str | None
    expected_error: str | None
    error_type: str | None
    verdict_reason: str | None
    odoo_version: str | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    duration_ms: int | None


class RunDetail(RunSummary):
    target_url: str | None
    target_db: str | None
    error_message: str | None
    traceback: str | None
    result: dict[str, Any] | None
    server_evidence: dict[str, Any] | None


class RunPage(BaseModel):
    items: list[RunSummary]
    total: int
    limit: int
    offset: int


class RunLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    ts: datetime
    level: str
    source: str
    message: str


class CustomScenarioIn(BaseModel):
    """Loose on purpose: types and rules are checked by custom_scenarios.validate_definition,
    which reports every problem as a translatable {field, code, params} error."""

    model_config = ConfigDict(extra="allow")

    name: Any = None
    description: Any = None
    purpose: Any = None
    category: Any = None
    severity: Any = "medium"
    operation: Any = None
    config: Any = None
    expected_outcome: Any = None
    expected_message: Any = None


class AnalysisRequest(BaseModel):
    lang: str = Field("en", pattern="^(en|ar)$")


class TargetStatus(BaseModel):
    reachable: bool
    url: str
    database: str
    server_version: str | None = None
    authenticated: bool = False
    addon_state: str | None = None
    addon_version: str | None = None
    latency_ms: int | None = None
    error: str | None = None
