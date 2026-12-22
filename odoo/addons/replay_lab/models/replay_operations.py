"""Declarative operation engine for user-defined (custom) scenarios.

Custom scenarios never carry code. They name one registered operation type and a
set of typed inputs. ``run_operation`` looks the type up in a fixed table, validates
every input against that operation's own schema, and runs a fixed handler. Unknown
operation types or inputs are refused before anything touches the database.

The backend validates the same schema first (backend/app/operations.py); this is
the second, independent check inside Odoo.
"""

import logging
import re
import time
import traceback

from odoo import _, api, models, release
from odoo.exceptions import UserError

_logger = logging.getLogger(__name__)

REFERENCE_RE = re.compile(r"^[A-Z0-9-]{3,20}$")


class OperationInputError(UserError):
    """Raised when an operation input fails validation inside Odoo."""


def _int(params, name, low, high):
    value = params.get(name)
    if isinstance(value, bool) or not isinstance(value, int):
        raise OperationInputError(_("Input '%s' must be an integer.", name))
    if value < low or value > high:
        raise OperationInputError(_("Input '%s' must be between %s and %s.", name, low, high))
    return value


def _choice(params, name, choices):
    value = params.get(name)
    if value not in choices:
        raise OperationInputError(_("Input '%s' must be one of: %s.", name, ", ".join(map(str, choices))))
    return value


def _bool(params, name):
    value = params.get(name)
    if not isinstance(value, bool):
        raise OperationInputError(_("Input '%s' must be true or false.", name))
    return value


class ReplayLabOperations(models.AbstractModel):
    _inherit = "replay.lab.engine"

    # Operation type -> (handler name, allowed input names)
    _OPERATIONS = {
        "required_field": ("_op_required_field", {"field", "provide_value"}),
        "record_exists": ("_op_record_exists", {"model", "record_id"}),
        "unique_constraint": ("_op_unique_constraint", {"reference", "duplicate"}),
        "access_check": ("_op_access_check", {"model", "operation", "as_user"}),
        "confirm_document": ("_op_confirm_document", {"confirmations"}),
        "quantity_constraint": ("_op_quantity_constraint", {"quantity"}),
        "unit_price_calculation": ("_op_unit_price_calculation", {"quantity", "amount_total"}),
        "config_lookup": ("_op_config_lookup", {"currency"}),
        "slow_operation": ("_op_slow_operation", {"sleep_seconds"}),
    }

    @api.model
    def list_operations(self):
        return sorted(self._OPERATIONS)

    @api.model
    def run_operation(self, operation, params=None, correlation_id=None):
        if operation not in self._OPERATIONS:
            raise UserError(_("Operation '%s' is not supported.", operation))
        if not self.env.user.has_group("base.group_system"):
            raise UserError(_("Only administrators may run REPLAY scenarios."))
        handler_name, allowed = self._OPERATIONS[operation]
        params = params if isinstance(params, dict) else {}
        unknown = sorted(set(params) - allowed)
        if unknown:
            raise OperationInputError(_("Unknown input(s) for %s: %s.", operation, ", ".join(unknown)))
        correlation_id = str(correlation_id or "")[:64]
        code = f"op:{operation}"

        _logger.info("REPLAY operation start op=%s correlation=%s", operation, correlation_id)
        started = time.monotonic()
        try:
            result = getattr(self, handler_name)(params, correlation_id)
        except Exception as exc:
            duration = int((time.monotonic() - started) * 1000)
            _logger.warning("REPLAY operation failed op=%s correlation=%s error=%s",
                            operation, correlation_id, type(exc).__name__)
            self._record_execution(code, correlation_id, params, "failed", duration,
                                   exc=exc, tb=traceback.format_exc())
            raise
        duration = int((time.monotonic() - started) * 1000)
        self._record_execution(code, correlation_id, params, "succeeded", duration)
        return {
            "status": "ok",
            "operation": operation,
            "correlation_id": correlation_id,
            "duration_ms": duration,
            "odoo_version": release.version,
            "result": result,
        }

    # ------------------------------------------------------------------ handlers
    def _op_required_field(self, params, correlation_id):
        field = _choice(params, "field", ["name", "reference"])
        provide = _bool(params, "provide_value")
        vals = {"name": "Required field check", "reference": self._ref("REQ", correlation_id),
                "correlation_id": correlation_id}
        if not provide:
            vals[field] = False
        record = self.env["replay.record"].create(vals)
        self.env.flush_all()  # the NOT NULL constraint is enforced by PostgreSQL on INSERT
        record.unlink()
        return {"field": field, "provided": provide}

    def _op_record_exists(self, params, correlation_id):
        model = _choice(params, "model", ["replay.record", "res.partner", "res.users"])
        record_id = _int(params, "record_id", 1, 2_000_000_000)
        record = self.env[model].browse(record_id)
        # Reading a stored field on a missing id raises MissingError in Odoo itself.
        return {"model": model, "id": record.id, "created": str(record.create_date)}

    def _op_unique_constraint(self, params, correlation_id):
        reference = params.get("reference")
        if not isinstance(reference, str) or not REFERENCE_RE.match(reference):
            raise OperationInputError(_("Input 'reference' must match [A-Z0-9-]{3,20}."))
        duplicate = _bool(params, "duplicate")
        Record = self.env["replay.record"]
        vals = {"name": "Unique reference check", "reference": reference, "correlation_id": correlation_id}
        created = Record.create(dict(vals))
        if duplicate:
            Record.create(dict(vals))
        self.env.flush_all()
        created.unlink()  # keep the table clean when the check passes
        return {"reference": reference, "duplicate": duplicate}

    def _op_access_check(self, params, correlation_id):
        model = _choice(params, "model", ["replay.secret", "replay.record", "replay.execution"])
        operation = _choice(params, "operation", ["read", "write", "create", "unlink"])
        as_user = _choice(params, "as_user", ["restricted", "admin"])
        user = self.env.ref("replay_lab.user_replay_restricted") if as_user == "restricted" else self.env.user
        self.env[model].with_user(user).check_access_rights(operation)
        return {"model": model, "operation": operation, "user": user.login, "allowed": True}

    def _op_confirm_document(self, params, correlation_id):
        confirmations = _int(params, "confirmations", 1, 3)
        record = self.env["replay.record"].create({
            "name": "Confirmation check", "reference": self._ref("CNF", correlation_id),
            "correlation_id": correlation_id,
        })
        for _i in range(confirmations):
            record.action_confirm()
        state = record.state
        record.unlink()
        return {"confirmations": confirmations, "state": state}

    def _op_quantity_constraint(self, params, correlation_id):
        quantity = _int(params, "quantity", -1000, 1000)
        record = self.env["replay.record"].create({
            "name": "Quantity check", "reference": self._ref("QTY", correlation_id),
            "quantity": quantity, "correlation_id": correlation_id,
        })
        record.unlink()
        return {"quantity": quantity}

    def _op_unit_price_calculation(self, params, correlation_id):
        quantity = _int(params, "quantity", 0, 1000)
        amount = _int(params, "amount_total", 0, 1_000_000)
        record = self.env["replay.record"].create({
            "name": "Unit price check", "reference": self._ref("UPC", correlation_id),
            "quantity": quantity, "amount_total": float(amount), "correlation_id": correlation_id,
        })
        price = record.average_unit_price()
        record.unlink()
        return {"quantity": quantity, "amount_total": amount, "average_unit_price": price}

    def _op_config_lookup(self, params, correlation_id):
        currency = _choice(params, "currency", ["USD", "EUR", "SAR", "JPY"])
        return self._scenario_key_error({"currency": currency}, correlation_id)

    def _op_slow_operation(self, params, correlation_id):
        seconds = _int(params, "sleep_seconds", 1, 30)
        time.sleep(seconds)
        return {"slept_seconds": seconds}
