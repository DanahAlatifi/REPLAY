"""Validation and conversion for user-defined scenarios.

Errors are returned as machine-readable codes ({field, code, params}) so the UI can
show them in Arabic or English; nothing user-supplied is executed.
"""

from .models import CustomScenario
from .operations import OPERATIONS, SUCCESS, get_operation
from .scenarios import ParamError, Scenario

CUSTOM_PREFIX = "custom:"
CATEGORIES = ("Data integrity", "Security", "Workflow", "Code defect", "Configuration", "Performance", "Control")
SEVERITIES = ("low", "medium", "high", "critical")
MAX_CUSTOM_SCENARIOS = 200
LIMITS = {"name": (3, 80), "description": (0, 1000), "purpose": (0, 500), "expected_message": (0, 200)}


class ScenarioValidationError(ValueError):
    def __init__(self, errors: list[dict]):
        super().__init__("; ".join(f"{e['field']}: {e['code']}" for e in errors))
        self.errors = errors


def _err(field: str, code: str, **params) -> dict:
    return {"field": field, "code": code, "params": params}


def validate_definition(data: dict) -> dict:
    """Return a clean definition or raise ScenarioValidationError with every problem found."""
    errors: list[dict] = []
    allowed = {"name", "description", "purpose", "category", "severity", "operation", "config",
               "expected_outcome", "expected_message"}
    for key in sorted(set(data) - allowed):
        errors.append(_err(key, "unknown_field"))

    clean: dict = {}
    for name, (low, high) in LIMITS.items():
        value = data.get(name)
        if value is None:
            value = ""
        if not isinstance(value, str):
            errors.append(_err(name, "type_string"))
            continue
        value = value.strip()
        if len(value) < low:
            errors.append(_err(name, "required" if low and not value else "too_short", min=low))
        elif len(value) > high:
            errors.append(_err(name, "too_long", max=high))
        clean[name] = value
    clean["expected_message"] = clean.get("expected_message") or None

    category = data.get("category")
    if category not in CATEGORIES:
        errors.append(_err("category", "invalid_choice", choices=list(CATEGORIES)))
    clean["category"] = category
    severity = data.get("severity", "medium")
    if severity not in SEVERITIES:
        errors.append(_err("severity", "invalid_choice", choices=list(SEVERITIES)))
    clean["severity"] = severity

    op = get_operation(data.get("operation") or "")
    if op is None:
        errors.append(_err("operation", "unknown_operation", value=str(data.get("operation"))[:48],
                           supported=sorted(OPERATIONS)))
        raise ScenarioValidationError(errors)
    clean["operation"] = op.key

    config = data.get("config") or {}
    if not isinstance(config, dict):
        errors.append(_err("config", "type_object"))
        config = {}
    known = {p.name for p in op.params}
    for key in sorted(set(config) - known):
        errors.append(_err(f"config.{key}", "unknown_param"))
    clean_config = {}
    for spec in op.params:
        try:
            clean_config[spec.name] = spec.coerce(config.get(spec.name, spec.default))
        except ParamError as exc:
            errors.append(_err(f"config.{spec.name}", "invalid_value", message=str(exc),
                               min=spec.min, max=spec.max, choices=list(spec.choices or []) or None))
    clean["config"] = clean_config

    outcome = data.get("expected_outcome") or op.default_outcome
    if outcome not in op.outcomes:
        errors.append(_err("expected_outcome", "invalid_outcome", choices=list(op.outcomes)))
    clean["expected_outcome"] = outcome
    if outcome == SUCCESS and clean.get("expected_message"):
        errors.append(_err("expected_message", "message_requires_error"))

    if errors:
        raise ScenarioValidationError(errors)
    return clean


def to_scenario(row: CustomScenario) -> Scenario:
    """A custom scenario as a regular Scenario: same engine, verdicts and reports as built-ins."""
    op = get_operation(row.operation)
    if op is None:  # operation removed from the registry since it was saved
        raise ScenarioValidationError([_err("operation", "unknown_operation", value=row.operation)])
    params = tuple(
        type(p)(name=p.name, type=p.type, default=row.config.get(p.name, p.default), label=p.label, help=p.help,
                min=p.min, max=p.max, choices=p.choices, pattern=p.pattern)
        for p in op.params
    )
    return Scenario(
        key=f"{CUSTOM_PREFIX}{row.id}",
        title=row.name,
        category=row.category,
        severity=row.severity,
        summary=row.description,
        description=row.purpose,
        expected_error=None if row.expected_outcome == SUCCESS else row.expected_outcome,
        expected_message=row.expected_message,
        params=params,
        client_timeout_param=op.client_timeout_param,
        tags=("custom", op.key),
        odoo_method="run_operation",
        odoo_code=op.key,
        source="custom",
    )


def to_dict(row: CustomScenario, run_count: int = 0, last_run: dict | None = None) -> dict:
    return {
        "id": row.id,
        "key": f"{CUSTOM_PREFIX}{row.id}",
        "name": row.name,
        "description": row.description,
        "purpose": row.purpose,
        "category": row.category,
        "severity": row.severity,
        "operation": row.operation,
        "config": row.config,
        "expected_outcome": row.expected_outcome,
        "expected_message": row.expected_message,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
        "run_count": run_count,
        "last_run": last_run,
        "plan": {
            "handler": f"replay.lab.engine.run_operation('{row.operation}')",
            "inputs": {k: v for k, v in row.config.items() if k != getattr(get_operation(row.operation), "client_timeout_param", None)},
            "expect": row.expected_outcome,
        },
    }
