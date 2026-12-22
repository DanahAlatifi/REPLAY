"""Registered operation types for custom scenarios.

A custom scenario is declarative: one operation type from this registry plus typed
inputs. There is no field for code, SQL, shell commands or scripts, and nothing a
user writes is ever evaluated. Each operation declares:

  * an input schema (typed, bounded ParamSpec list; unknown inputs are rejected),
  * the outcomes it can produce (what a user may choose as the expected result),
  * the fixed Odoo handler it maps to (replay.lab.engine.run_operation(<key>)).

The addon validates the same inputs again inside Odoo (models/replay_operations.py).
Outcome names were taken from real Odoo 17 JSON-RPC responses.
"""

from dataclasses import dataclass, field

from .scenarios import CLIENT_TIMEOUT, ParamSpec

SUCCESS = "success"


@dataclass(frozen=True)
class Operation:
    key: str
    group: str
    title: str
    description: str
    params: tuple[ParamSpec, ...]
    outcomes: tuple[str, ...]  # SUCCESS and/or short exception names observed by the client
    default_outcome: str
    client_timeout_param: str | None = None
    odoo_inputs: tuple[str, ...] = field(default_factory=tuple)  # params forwarded to Odoo

    def to_dict(self) -> dict:
        return {
            "key": self.key,
            "group": self.group,
            "title": self.title,
            "description": self.description,
            "params": [p.to_dict() for p in self.params],
            "outcomes": list(self.outcomes),
            "default_outcome": self.default_outcome,
            "handler": f"replay.lab.engine.run_operation('{self.key}')",
        }


def _op(key, group, title, description, params, outcomes, default_outcome, client_timeout_param=None):
    inputs = tuple(p.name for p in params if p.name != client_timeout_param)
    return Operation(key, group, title, description, tuple(params), tuple(outcomes), default_outcome,
                     client_timeout_param, inputs)


OPERATIONS: dict[str, Operation] = {
    o.key: o
    for o in [
        _op("required_field", "Data integrity", "Validate a required field",
            "Creates a replay.record, optionally leaving a mandatory field empty. PostgreSQL's NOT NULL constraint rejects it.",
            [ParamSpec("field", "choice", "name", "Field", "Mandatory field to check", choices=("name", "reference")),
             ParamSpec("provide_value", "bool", False, "Provide a value", "If true the field is filled and the check passes")],
            [SUCCESS, "ValidationError"], "ValidationError"),
        _op("record_exists", "Data integrity", "Check that a record exists",
            "Reads a stored field of the given record. A missing or deleted id raises MissingError.",
            [ParamSpec("model", "choice", "replay.record", "Model", "Model to look in", choices=("replay.record", "res.partner", "res.users")),
             ParamSpec("record_id", "int", 987654321, "Record ID", "Id to look up", min=1, max=2_000_000_000)],
            [SUCCESS, "MissingError"], "MissingError"),
        _op("unique_constraint", "Data integrity", "Test a unique constraint",
            "Inserts one or two records with the same reference. A duplicate violates the PostgreSQL UNIQUE constraint.",
            [ParamSpec("reference", "str", "DUP-100", "Reference", "A–Z, 0–9 and -, 3–20 characters", pattern=r"[A-Z0-9-]{3,20}"),
             ParamSpec("duplicate", "bool", True, "Insert a duplicate", "If false only one record is inserted")],
            [SUCCESS, "ValidationError"], "ValidationError"),
        _op("access_check", "Security", "Check user access permissions",
            "Checks Odoo access rights for a model and operation as the restricted test user or as the administrator.",
            [ParamSpec("model", "choice", "replay.secret", "Model", "Model to check", choices=("replay.secret", "replay.record", "replay.execution")),
             ParamSpec("operation", "choice", "read", "Operation", "Access right to check", choices=("read", "write", "create", "unlink")),
             ParamSpec("as_user", "choice", "restricted", "As user", "Who performs the check", choices=("restricted", "admin"))],
            [SUCCESS, "AccessError"], "AccessError"),
        _op("confirm_document", "Workflow", "Validate a business rule: confirmation",
            "Confirms a document one or more times. Confirming an already confirmed document is refused.",
            [ParamSpec("confirmations", "int", 2, "Confirmations", "How many times to confirm", min=1, max=3)],
            [SUCCESS, "UserError"], "UserError"),
        _op("quantity_constraint", "Data integrity", "Validate a field constraint: quantity",
            "Creates a record with the given quantity. The @api.constrains rule rejects negative values.",
            [ParamSpec("quantity", "int", -5, "Quantity", "Value to store", min=-1000, max=1000)],
            [SUCCESS, "ValidationError"], "ValidationError"),
        _op("unit_price_calculation", "Code defect", "Run a controlled calculation: unit price",
            "Computes amount_total / quantity with the deliberately unguarded average_unit_price().",
            [ParamSpec("quantity", "int", 0, "Quantity", "Divisor; 0 triggers the defect", min=0, max=1000),
             ParamSpec("amount_total", "int", 100, "Amount", "Dividend", min=0, max=1_000_000)],
            [SUCCESS, "ZeroDivisionError"], "ZeroDivisionError"),
        _op("config_lookup", "Configuration", "Look up a configuration value",
            "Reads the FX rate table in ir.config_parameter (USD and EUR are configured).",
            [ParamSpec("currency", "choice", "SAR", "Currency", "Rate to look up", choices=("USD", "EUR", "SAR", "JPY"))],
            [SUCCESS, "KeyError"], "KeyError"),
        _op("slow_operation", "Performance", "Run a controlled slow operation",
            "The server works for sleep_seconds (max 30) while REPLAY waits at most client_timeout seconds.",
            [ParamSpec("sleep_seconds", "int", 5, "Server work (s)", "How long the server works", min=1, max=30),
             ParamSpec("client_timeout", "int", 2, "Client timeout (s)", "How long REPLAY waits", min=1, max=20)],
            [SUCCESS, CLIENT_TIMEOUT], CLIENT_TIMEOUT, client_timeout_param="client_timeout"),
    ]
}


def get_operation(key: str) -> Operation | None:
    return OPERATIONS.get(key)
