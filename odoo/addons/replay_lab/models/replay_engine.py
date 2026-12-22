"""Allowlisted scenario engine.

``run_scenario`` is the only public entry point REPLAY calls. It dispatches to a
fixed table of handlers; anything else is refused. Each handler triggers a
genuine failure path inside Odoo so the resulting exception, traceback and
transaction behaviour are exactly what a production incident would produce.
"""

import json
import logging
import re
import time
import traceback

from odoo import SUPERUSER_ID, _, api, models, release
from odoo.exceptions import UserError

_logger = logging.getLogger(__name__)

MAX_SLEEP_SECONDS = 30
REFERENCE_PATTERN = re.compile(r"^[A-Z0-9-]{3,20}$")


def _clamp_int(value, default, low, high):
    try:
        value = int(value)
    except (TypeError, ValueError):
        value = default
    return max(low, min(high, value))


class ReplayLabEngine(models.AbstractModel):
    _name = "replay.lab.engine"
    _description = "REPLAY Lab scenario engine"

    # ------------------------------------------------------------------
    # Public RPC API
    # ------------------------------------------------------------------
    @api.model
    def list_scenarios(self):
        """Return the allowlisted scenario codes this addon can execute."""
        return sorted(self._handlers())

    @api.model
    def run_scenario(self, code, params=None, correlation_id=None):
        handlers = self._handlers()
        if code not in handlers:
            raise UserError(_("Scenario '%s' is not allowlisted.", code))
        if not self.env.user.has_group("base.group_system"):
            raise UserError(_("Only administrators may run REPLAY scenarios."))
        params = params if isinstance(params, dict) else {}
        correlation_id = str(correlation_id or "")[:64]

        _logger.info("REPLAY scenario start code=%s correlation=%s", code, correlation_id)
        started = time.monotonic()
        try:
            result = handlers[code](params, correlation_id)
        except Exception as exc:
            duration = int((time.monotonic() - started) * 1000)
            _logger.warning(
                "REPLAY scenario failed code=%s correlation=%s error=%s",
                code, correlation_id, type(exc).__name__,
            )
            self._record_execution(
                code, correlation_id, params, "failed", duration,
                exc=exc, tb=traceback.format_exc(),
            )
            raise
        duration = int((time.monotonic() - started) * 1000)
        self._record_execution(code, correlation_id, params, "succeeded", duration)
        _logger.info("REPLAY scenario succeeded code=%s correlation=%s", code, correlation_id)
        return {
            "status": "ok",
            "scenario": code,
            "correlation_id": correlation_id,
            "duration_ms": duration,
            "odoo_version": release.version,
            "result": result,
        }

    # ------------------------------------------------------------------
    # Evidence
    # ------------------------------------------------------------------
    def _record_execution(self, code, correlation_id, params, status, duration, exc=None, tb=None):
        vals = {
            "scenario_code": code,
            "correlation_id": correlation_id,
            "status": status,
            "params_json": json.dumps(params, default=str, sort_keys=True),
            "duration_ms": duration,
            "odoo_version": release.version,
            "database": self.env.cr.dbname,
        }
        if exc is not None:
            vals.update({
                "exception_type": f"{type(exc).__module__}.{type(exc).__name__}",
                "exception_message": str(exc)[:4000],
                "server_traceback": (tb or "")[-20000:],
            })
        try:
            # Independent cursor: committed even if the scenario transaction rolls back.
            with self.env.registry.cursor() as cr:
                env = api.Environment(cr, SUPERUSER_ID, {})
                env["replay.execution"].create(vals)
        except Exception:  # evidence must never mask the real failure
            _logger.exception("REPLAY could not record execution evidence")

    # ------------------------------------------------------------------
    # Allowlist
    # ------------------------------------------------------------------
    def _handlers(self):
        return {
            "baseline_healthcheck": self._scenario_baseline,
            "validation_error": self._scenario_validation_error,
            "unique_constraint": self._scenario_unique_constraint,
            "access_error": self._scenario_access_error,
            "missing_record": self._scenario_missing_record,
            "user_error": self._scenario_user_error,
            "zero_division": self._scenario_zero_division,
            "key_error": self._scenario_key_error,
            "slow_operation": self._scenario_slow_operation,
        }

    def _ref(self, prefix, correlation_id):
        token = re.sub(r"[^A-Z0-9]", "", (correlation_id or "").upper())[:10] or "LOCAL"
        return f"{prefix}-{token}"[:20]

    # ------------------------------------------------------------------
    # Scenarios
    # ------------------------------------------------------------------
    def _scenario_baseline(self, params, correlation_id):
        Record = self.env["replay.record"]
        record = Record.create({
            "name": "Baseline check",
            "reference": self._ref("BASE", correlation_id) + str(int(time.time() * 1000))[-4:],
            "quantity": 2,
            "amount_total": 10.0,
            "correlation_id": correlation_id,
        })
        record.action_confirm()
        price = record.average_unit_price()
        record.unlink()
        return {"average_unit_price": price, "checks": ["create", "confirm", "compute", "unlink"]}

    def _scenario_validation_error(self, params, correlation_id):
        quantity = _clamp_int(params.get("quantity"), -5, -1000, 1000)
        self.env["replay.record"].create({
            "name": "Negative quantity order",
            "reference": self._ref("VAL", correlation_id),
            "quantity": quantity,
            "correlation_id": correlation_id,
        })
        return {"quantity": quantity}

    def _scenario_unique_constraint(self, params, correlation_id):
        reference = str(params.get("reference") or "DUP-001").upper()
        if not REFERENCE_PATTERN.match(reference):
            raise UserError(_("Invalid reference format."))
        Record = self.env["replay.record"]
        vals = {"name": "Duplicate reference", "reference": reference, "correlation_id": correlation_id}
        Record.create(dict(vals))
        Record.create(dict(vals))
        self.env.flush_all()  # forces the INSERTs -> real UniqueViolation
        return {"reference": reference}

    def _scenario_access_error(self, params, correlation_id):
        restricted = self.env.ref("replay_lab.user_replay_restricted")
        self.env["replay.secret"].with_user(restricted).search([])
        return {"user": restricted.login}

    def _scenario_missing_record(self, params, correlation_id):
        record_id = _clamp_int(params.get("record_id"), 987654321, 1, 2_000_000_000)
        record = self.env["replay.record"].browse(record_id)
        # Field access on a stale/deleted id is what raises MissingError in Odoo 17
        # (read() silently filters out missing ids).
        return {"id": record.id, "name": record.name, "reference": record.reference}

    def _scenario_user_error(self, params, correlation_id):
        record = self.env["replay.record"].create({
            "name": "Double confirmation",
            "reference": self._ref("USR", correlation_id),
            "correlation_id": correlation_id,
        })
        record.action_confirm()
        record.action_confirm()
        return {"state": record.state}

    def _scenario_zero_division(self, params, correlation_id):
        record = self.env["replay.record"].create({
            "name": "Empty order pricing",
            "reference": self._ref("ZDV", correlation_id),
            "quantity": 0,
            "amount_total": 125.0,
            "correlation_id": correlation_id,
        })
        return {"average_unit_price": record.average_unit_price()}

    def _scenario_key_error(self, params, correlation_id):
        currency = str(params.get("currency") or "SAR").upper()[:3]
        raw = self.env["ir.config_parameter"].sudo().get_param("replay_lab.fx_rates", "{}")
        rates = json.loads(raw)
        rate = rates[currency]  # unsupported currency -> real KeyError
        return {"currency": currency, "rate": rate}

    def _scenario_slow_operation(self, params, correlation_id):
        seconds = _clamp_int(params.get("sleep_seconds"), 5, 1, MAX_SLEEP_SECONDS)
        time.sleep(seconds)
        return {"slept_seconds": seconds}
