"""The allowlist of replayable failure scenarios.

Only scenarios declared here can be executed. Each maps 1:1 to a handler in the
Odoo addon ``replay_lab`` (``replay.lab.engine.run_scenario``). Parameters are
declared with strict types and bounds; anything not declared is rejected.
"""

import re
from dataclasses import asdict, dataclass, field
from typing import Any


class ParamError(ValueError):
    """Raised when user-supplied scenario parameters are invalid."""


@dataclass(frozen=True)
class ParamSpec:
    name: str
    type: str  # "int" | "str" | "choice" | "bool"
    default: Any
    label: str
    help: str = ""
    min: int | None = None
    max: int | None = None
    choices: tuple[str, ...] | None = None
    pattern: str | None = None

    def coerce(self, value: Any) -> Any:
        if self.type == "int":
            if isinstance(value, bool):
                raise ParamError(f"'{self.name}' must be an integer")
            try:
                ivalue = int(value)
            except (TypeError, ValueError):
                raise ParamError(f"'{self.name}' must be an integer") from None
            if isinstance(value, float) and not value.is_integer():
                raise ParamError(f"'{self.name}' must be an integer")
            if self.min is not None and ivalue < self.min:
                raise ParamError(f"'{self.name}' must be >= {self.min}")
            if self.max is not None and ivalue > self.max:
                raise ParamError(f"'{self.name}' must be <= {self.max}")
            return ivalue
        if self.type == "choice":
            if value not in (self.choices or ()):
                raise ParamError(f"'{self.name}' must be one of: {', '.join(self.choices or ())}")
            return value
        if self.type == "bool":
            if not isinstance(value, bool):
                raise ParamError(f"'{self.name}' must be true or false")
            return value
        if self.type == "str":
            if not isinstance(value, str):
                raise ParamError(f"'{self.name}' must be a string")
            if self.pattern and not re.fullmatch(self.pattern, value):
                raise ParamError(f"'{self.name}' must match {self.pattern}")
            return value
        raise ParamError(f"Unsupported parameter type for '{self.name}'")  # pragma: no cover

    def to_dict(self) -> dict:
        data = asdict(self)
        data["choices"] = list(self.choices) if self.choices else None
        return data


@dataclass(frozen=True)
class Scenario:
    key: str
    title: str
    category: str
    severity: str  # "low" | "medium" | "high" | "critical"
    summary: str
    description: str
    expected_error: str | None  # short exception class name observed by the RPC client
    expected_message: str | None = None  # substring the message must contain
    params: tuple[ParamSpec, ...] = field(default_factory=tuple)
    client_timeout_param: str | None = None
    tags: tuple[str, ...] = field(default_factory=tuple)
    # How the engine reaches Odoo: built-ins call run_scenario(key); custom scenarios call
    # run_operation(operation_type). Both go through the same executor and reports.
    odoo_method: str = "run_scenario"
    odoo_code: str | None = None
    source: str = "builtin"

    @property
    def target_code(self) -> str:
        return self.odoo_code or self.key

    def validate_params(self, raw: dict | None) -> dict:
        raw = dict(raw or {})
        known = {p.name for p in self.params}
        unknown = sorted(set(raw) - known)
        if unknown:
            raise ParamError(f"Unknown parameter(s): {', '.join(unknown)}")
        clean = {}
        for spec in self.params:
            value = raw.get(spec.name, spec.default)
            clean[spec.name] = spec.coerce(value)
        return clean

    def to_dict(self) -> dict:
        return {
            "key": self.key,
            "title": self.title,
            "category": self.category,
            "severity": self.severity,
            "summary": self.summary,
            "description": self.description,
            "expected_error": self.expected_error,
            "expected_message": self.expected_message,
            "params": [p.to_dict() for p in self.params],
            "tags": list(self.tags),
            "target": "odoo-17",
            "source": self.source,
        }

    def to_snapshot(self) -> dict:
        """Frozen copy stored on each run, so history stays accurate after a custom scenario is edited or deleted."""
        data = self.to_dict()
        data.update({
            "client_timeout_param": self.client_timeout_param,
            "odoo_method": self.odoo_method,
            "odoo_code": self.target_code,
        })
        return data

    @classmethod
    def from_snapshot(cls, data: dict) -> "Scenario":
        params = tuple(
            ParamSpec(
                name=p["name"], type=p["type"], default=p["default"], label=p.get("label", p["name"]),
                help=p.get("help", ""), min=p.get("min"), max=p.get("max"),
                choices=tuple(p["choices"]) if p.get("choices") else None, pattern=p.get("pattern"),
            )
            for p in data.get("params", [])
        )
        return cls(
            key=data["key"], title=data.get("title", data["key"]), category=data.get("category", ""),
            severity=data.get("severity", "medium"), summary=data.get("summary", ""),
            description=data.get("description", ""), expected_error=data.get("expected_error"),
            expected_message=data.get("expected_message"), params=params,
            client_timeout_param=data.get("client_timeout_param"), tags=tuple(data.get("tags", [])),
            odoo_method=data.get("odoo_method", "run_scenario"), odoo_code=data.get("odoo_code"),
            source=data.get("source", "builtin"),
        )


CLIENT_TIMEOUT = "replay.ClientTimeout"

SCENARIOS: dict[str, Scenario] = {
    s.key: s
    for s in [
        Scenario(
            key="baseline_healthcheck",
            title="Baseline health check",
            category="Control",
            severity="low",
            summary="Create, confirm, price and delete a record. Must succeed.",
            description=(
                "Control scenario proving the target environment is healthy. It exercises the ORM "
                "end to end (create, business method, computation, unlink). Any error is unexpected."
            ),
            expected_error=None,
            tags=("control", "orm"),
        ),
        Scenario(
            key="validation_error",
            title="Constraint validation failure",
            category="Data integrity",
            severity="medium",
            summary="Creating a record with a negative quantity trips an @api.constrains check.",
            description=(
                "Reproduces a user-facing validation incident: a Python constraint on replay.record "
                "rejects negative quantities and the whole transaction is rolled back."
            ),
            expected_error="ValidationError",
            expected_message="Quantity must be zero or positive",
            params=(
                ParamSpec("quantity", "int", -5, "Quantity", "Negative value to submit", min=-1000, max=-1),
            ),
            tags=("constraint", "orm"),
        ),
        Scenario(
            key="unique_constraint",
            title="Duplicate key (SQL unique constraint)",
            category="Data integrity",
            severity="high",
            summary="Two records with the same reference violate a PostgreSQL UNIQUE constraint.",
            description=(
                "PostgreSQL raises UniqueViolation (IntegrityError) on flush. Odoo's RPC layer converts "
                "it to a ValidationError for the client; the raw database error is kept in the server evidence."
            ),
            expected_error="ValidationError",
            expected_message="must be unique",
            params=(
                ParamSpec(
                    "reference", "str", "DUP-001", "Reference", "Duplicated reference (A-Z, 0-9, -)",
                    pattern=r"[A-Z0-9-]{3,20}",
                ),
            ),
            tags=("postgresql", "integrity"),
        ),
        Scenario(
            key="access_error",
            title="Access rights denial",
            category="Security",
            severity="high",
            summary="A low-privilege user reads a model restricted to administrators.",
            description=(
                "The addon switches to the restricted internal user 'replay_restricted' and searches "
                "replay.secret, which only Settings administrators may read. Odoo's ACL check raises AccessError."
            ),
            expected_error="AccessError",
            tags=("acl", "security"),
        ),
        Scenario(
            key="missing_record",
            title="Missing record",
            category="Data integrity",
            severity="medium",
            summary="Reading a record id that does not exist (stale reference / deleted row).",
            description="Typical after a concurrent delete or a stale link. Odoo raises MissingError on read.",
            expected_error="MissingError",
            params=(
                ParamSpec(
                    "record_id", "int", 987654321, "Record ID", "An id that does not exist",
                    min=1_000_000, max=2_000_000_000,
                ),
            ),
            tags=("orm",),
        ),
        Scenario(
            key="user_error",
            title="Business rule violation",
            category="Workflow",
            severity="medium",
            summary="Confirming an already-confirmed document (double-click / retry incident).",
            description="The second call to action_confirm() raises a UserError, as a duplicate button click would.",
            expected_error="UserError",
            expected_message="already confirmed",
            tags=("workflow",),
        ),
        Scenario(
            key="zero_division",
            title="Unhandled server exception",
            category="Code defect",
            severity="critical",
            summary="Average unit price computed on a zero-quantity order divides by zero.",
            description=(
                "A genuine programming defect: average_unit_price() does not guard quantity == 0. "
                "Produces an unhandled ZeroDivisionError with a full server traceback."
            ),
            expected_error="ZeroDivisionError",
            tags=("defect", "traceback"),
        ),
        Scenario(
            key="key_error",
            title="Missing configuration key",
            category="Configuration",
            severity="high",
            summary="Currency conversion looks up a rate that is not configured.",
            description=(
                "The FX table in ir.config_parameter only contains USD and EUR. Choosing SAR or JPY raises "
                "KeyError; choosing USD or EUR does not reproduce the incident."
            ),
            expected_error="KeyError",
            params=(
                ParamSpec(
                    "currency", "choice", "SAR", "Currency", "USD/EUR are configured, SAR/JPY are not",
                    choices=("SAR", "JPY", "USD", "EUR"),
                ),
            ),
            tags=("configuration",),
        ),
        Scenario(
            key="slow_operation",
            title="Slow operation / client timeout",
            category="Performance",
            severity="high",
            summary="A server call takes longer than the client is willing to wait.",
            description=(
                "The server sleeps for sleep_seconds while REPLAY waits at most client_timeout seconds. "
                "Reproduced when the sleep is longer than the timeout. Server sleep is capped at 30 s."
            ),
            expected_error=CLIENT_TIMEOUT,
            params=(
                ParamSpec("sleep_seconds", "int", 6, "Server work (s)", "Simulated slow work", min=1, max=30),
                ParamSpec("client_timeout", "int", 3, "Client timeout (s)", "How long REPLAY waits", min=1, max=20),
            ),
            client_timeout_param="client_timeout",
            tags=("timeout", "performance"),
        ),
    ]
}


def get_scenario(key: str) -> Scenario | None:
    return SCENARIOS.get(key)
