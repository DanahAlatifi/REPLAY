"""An in-process stand-in for Odoo's /jsonrpc endpoint, used only by unit tests.

It speaks the real JSON-RPC wire format (including Odoo's error envelope) through
an httpx.MockTransport, so the real OdooClient and executor code paths run.
The behaviour table mirrors what the replay_lab addon does in a real Odoo 17.
"""

import json

import httpx

ODOO_ERRORS = {
    "validation_error": ("odoo.exceptions.ValidationError", "Quantity must be zero or positive (got -5)."),
    "unique_constraint": (
        "odoo.exceptions.ValidationError",
        "The operation cannot be completed: Reference must be unique per replay record.",
    ),
    "access_error": ("odoo.exceptions.AccessError", "You are not allowed to access 'Replay Secret' (replay.secret) records."),
    "missing_record": ("odoo.exceptions.MissingError", "Record does not exist or has been deleted."),
    "user_error": ("odoo.exceptions.UserError", "Replay record USR-1 is already confirmed."),
    "zero_division": ("builtins.ZeroDivisionError", "float division by zero"),
}


class FakeOdoo:
    def __init__(self, addon_state: str = "installed", password: str = "admin"):
        self.addon_state = addon_state
        self.password = password
        self.calls: list[tuple] = []
        self.evidence: dict[str, dict] = {}
        self.down = False
        self.overrides: dict[str, tuple[str, str] | None] = {}

    # ------------------------------------------------------------------
    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handle)

    def _error(self, req_id, name, message, debug=None):
        debug = debug or f'Traceback (most recent call last):\n  File "replay_engine.py", line 1\n{name}: {message}\n'
        return httpx.Response(200, json={
            "jsonrpc": "2.0", "id": req_id,
            "error": {"code": 200, "message": "Odoo Server Error",
                      "data": {"name": name, "message": message, "debug": debug, "arguments": [message]}},
        })

    def _ok(self, req_id, result):
        return httpx.Response(200, json={"jsonrpc": "2.0", "id": req_id, "result": result})

    def handle(self, request: httpx.Request) -> httpx.Response:
        if self.down:
            raise httpx.ConnectError("Connection refused", request=request)
        body = json.loads(request.content)
        params, req_id = body["params"], body["id"]
        service, method, args = params["service"], params["method"], params["args"]
        self.calls.append((service, method, args))

        if service == "common" and method == "version":
            return self._ok(req_id, {"server_version": "17.0", "protocol_version": 1})
        if service == "common" and method == "authenticate":
            return self._ok(req_id, 2 if args[2] == self.password else False)
        if service == "object" and method == "execute_kw":
            _db, _uid, _pwd, model, meth, m_args, m_kwargs = args
            return self._execute(req_id, request, model, meth, m_args, m_kwargs)
        return self._error(req_id, "werkzeug.exceptions.NotFound", "unknown service")

    def _execute(self, req_id, request, model, meth, m_args, m_kwargs):
        if model == "ir.module.module":
            if self.addon_state == "absent":
                return self._ok(req_id, [])
            return self._ok(req_id, [{"id": 1, "name": "replay_lab", "state": self.addon_state,
                                      "latest_version": "17.0.1.0.0"}])
        if model == "replay.execution":
            corr = m_args[0][0][2]
            row = self.evidence.get(corr)
            return self._ok(req_id, [row] if row else [])
        if model == "replay.lab.engine" and meth == "run_operation":
            return self._operation(req_id, request, *m_args)
        if model == "replay.lab.engine" and meth == "run_scenario":
            code, sc_params, corr = m_args
            if code in self.overrides:
                override = self.overrides[code]
                if override is None:
                    return self._ok(req_id, {"status": "ok", "result": {}})
                return self._error(req_id, *override)
            if code == "slow_operation":
                if sc_params.get("sleep_seconds", 0) > (request.extensions.get("timeout", {}).get("read") or 999):
                    raise httpx.ReadTimeout("timed out", request=request)
                return self._ok(req_id, {"status": "ok", "result": {"slept_seconds": sc_params["sleep_seconds"]}})
            if code == "key_error":
                if sc_params.get("currency") in ("USD", "EUR"):
                    return self._ok(req_id, {"status": "ok", "result": {"rate": 1.0}})
                self.evidence[corr] = {"status": "failed", "exception_type": "builtins.KeyError"}
                return self._error(req_id, "builtins.KeyError", f"'{sc_params.get('currency')}'")
            if code in ODOO_ERRORS:
                name, message = ODOO_ERRORS[code]
                self.evidence[corr] = {"status": "failed", "exception_type": name, "server_traceback": "tb"}
                return self._error(req_id, name, message)
            if code == "baseline_healthcheck":
                self.evidence[corr] = {"status": "succeeded"}
                return self._ok(req_id, {"status": "ok", "result": {"average_unit_price": 5.0}})
            return self._error(req_id, "odoo.exceptions.UserError", f"Scenario '{code}' is not allowlisted.")
        return self._error(req_id, "builtins.ValueError", f"unexpected model {model}")


ZERO_TB = (
    "Traceback (most recent call last):\n"
    '  File "/mnt/extra-addons/replay_lab/models/replay_operations.py", line 74, in run_operation\n'
    "    result = getattr(self, handler_name)(params, correlation_id)\n"
    '  File "/mnt/extra-addons/replay_lab/models/replay_record.py", line 52, in average_unit_price\n'
    "    return self.amount_total / self.quantity\n"
    "ZeroDivisionError: float division by zero\n"
)


def _operation(self, req_id, request, op, p, corr):
    """run_operation as observed on real Odoo 17 (see backend/app/operations.py)."""
    self.calls.append(("operation", op, p))

    def fail(name, message, server_type=None, server_message=None, tb=None):
        self.evidence[corr] = {"status": "failed", "exception_type": server_type or name,
                               "exception_message": server_message or message, "server_traceback": tb or "tb",
                               "duration_ms": 4}
        return self._error(req_id, name, message, tb)

    ok = self._ok(req_id, {"status": "ok", "operation": op, "result": dict(p)})
    if op == "required_field":
        if not p["provide_value"]:
            return fail("odoo.exceptions.ValidationError",
                        "The operation cannot be completed:\n- Create/update: a mandatory field is not set.",
                        "psycopg2.errors.NotNullViolation",
                        f'null value in column "{p["field"]}" of relation "replay_record" violates not-null constraint')
        return ok
    if op == "record_exists":
        return ok if p["record_id"] < 1000 else fail(
            "odoo.exceptions.MissingError",
            f"Record does not exist or has been deleted.\n(Record: {p['model']}({p['record_id']},), User: 2)")
    if op == "unique_constraint":
        if p["duplicate"]:
            return fail("odoo.exceptions.ValidationError",
                        "The operation cannot be completed: Reference must be unique per replay record.",
                        "psycopg2.errors.UniqueViolation",
                        'duplicate key value violates unique constraint "replay_record_reference_unique"\n'
                        f"DETAIL:  Key (reference)=({p['reference']}) already exists.")
        return ok
    if op == "access_check":
        denied = p["as_user"] == "restricted" and (p["model"] == "replay.secret" or
                                                   (p["model"] == "replay.execution" and p["operation"] != "read"))
        if denied:
            verb = "access" if p["operation"] == "read" else "modify"
            return fail("odoo.exceptions.AccessError", f"You are not allowed to {verb} 'X' ({p['model']}) records.")
        return ok
    if op == "confirm_document":
        return fail("odoo.exceptions.UserError", "Replay record CNF-1 is already confirmed.") if p["confirmations"] > 1 else ok
    if op == "quantity_constraint":
        return fail("odoo.exceptions.ValidationError", f"Quantity must be zero or positive (got {p['quantity']}).") if p["quantity"] < 0 else ok
    if op == "unit_price_calculation":
        return fail("builtins.ZeroDivisionError", "float division by zero", tb=ZERO_TB) if p["quantity"] == 0 else ok
    if op == "config_lookup":
        return fail("builtins.KeyError", p["currency"]) if p["currency"] in ("SAR", "JPY") else ok
    if op == "slow_operation":
        if p["sleep_seconds"] > (request.extensions.get("timeout", {}).get("read") or 999):
            raise httpx.ReadTimeout("timed out", request=request)
        return ok
    return self._error(req_id, "odoo.exceptions.UserError", f"Operation '{op}' is not supported.")


FakeOdoo._operation = _operation
