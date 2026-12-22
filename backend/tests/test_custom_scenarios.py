import pytest

from app.custom_scenarios import validate_definition, ScenarioValidationError
from app.operations import OPERATIONS

BASE = {
    "name": "Negative quantity on order import",
    "description": "Imported order lines arrive with negative quantities.",
    "purpose": "Confirm the quantity constraint rejects the import.",
    "category": "Data integrity",
    "severity": "high",
    "operation": "quantity_constraint",
    "config": {"quantity": -7},
    "expected_outcome": "ValidationError",
    "expected_message": "zero or positive",
}


def codes(resp):
    return {(e["field"], e["code"]) for e in resp.json()["detail"]}


def create(api, **over):
    return api.post("/api/custom-scenarios", json={**BASE, **over})


def test_operations_registry_endpoint(api):
    ops = api.get("/api/operations").json()
    assert {o["key"] for o in ops} == set(OPERATIONS)
    q = next(o for o in ops if o["key"] == "quantity_constraint")
    assert q["outcomes"] == ["success", "ValidationError"]
    assert q["params"][0]["min"] == -1000
    assert q["handler"] == "replay.lab.engine.run_operation('quantity_constraint')"


def test_create_custom_scenario(api):
    resp = create(api)
    assert resp.status_code == 201
    body = resp.json()
    assert body["key"] == f"custom:{body['id']}"
    assert body["config"] == {"quantity": -7}
    assert body["plan"] == {"handler": "replay.lab.engine.run_operation('quantity_constraint')",
                            "inputs": {"quantity": -7}, "expect": "ValidationError"}
    assert body["run_count"] == 0
    assert api.get("/api/custom-scenarios").json()[0]["id"] == body["id"]
    assert api.get("/api/stats").json()["custom_scenario_count"] == 1


def test_defaults_fill_missing_config(api):
    body = create(api, config={}, expected_outcome=None).json()
    assert body["config"] == {"quantity": -5}
    assert body["expected_outcome"] == "ValidationError"


def test_edit_custom_scenario(api):
    sid = create(api).json()["id"]
    resp = api.put(f"/api/custom-scenarios/{sid}", json={**BASE, "description": "Updated description",
                                                         "config": {"quantity": 4}, "expected_outcome": "success",
                                                         "expected_message": ""})
    assert resp.status_code == 200, resp.text
    body = api.get(f"/api/custom-scenarios/{sid}").json()
    assert body["description"] == "Updated description"
    assert body["config"] == {"quantity": 4}
    assert body["expected_outcome"] == "success"
    assert body["expected_message"] is None


def test_delete_custom_scenario_keeps_history(api):
    sid = create(api).json()["id"]
    run_id = api.post("/api/runs", json={"scenario_key": f"custom:{sid}"}).json()["id"]
    assert api.delete(f"/api/custom-scenarios/{sid}").status_code == 204
    assert api.get(f"/api/custom-scenarios/{sid}").status_code == 404
    # History and reports survive through the run's frozen snapshot.
    run = api.get(f"/api/runs/{run_id}").json()
    assert run["scenario_title"] == BASE["name"] and run["scenario_source"] == "custom"
    report = api.get(f"/api/runs/{run_id}/report").json()
    assert report["scenario"]["title"] == BASE["name"]
    assert "run_operation('quantity_constraint'" in report["reproduce"]["odoo_shell"]
    # The deleted scenario can no longer be run.
    assert api.post("/api/runs", json={"scenario_key": f"custom:{sid}"}).status_code == 422


@pytest.mark.parametrize("operation", ["execute_python", "sql_query", "shell", "", None, "../etc/passwd"])
def test_unsupported_operations_rejected(api, operation):
    resp = create(api, operation=operation)
    assert resp.status_code == 422
    assert ("operation", "unknown_operation") in codes(resp)


def test_no_code_fields_accepted(api):
    resp = create(api, code="import os; os.system('rm -rf /')", sql="DROP TABLE replay_runs")
    assert resp.status_code == 422
    assert {("code", "unknown_field"), ("sql", "unknown_field")} <= codes(resp)


@pytest.mark.parametrize("config,field", [
    ({"quantity": 5000}, "config.quantity"),
    ({"quantity": "abc"}, "config.quantity"),
    ({"quantity": True}, "config.quantity"),
    ({"quantity": 1, "script": "x"}, "config.script"),
])
def test_parameter_validation(api, config, field):
    resp = create(api, config=config)
    assert resp.status_code == 422
    assert field in {f for f, _ in codes(resp)}


def test_definition_validation_codes(api):
    resp = create(api, name="ab", category="Astrology", severity="extreme", expected_outcome="KeyError",
                  description="x" * 1001)
    assert {("name", "too_short"), ("category", "invalid_choice"), ("severity", "invalid_choice"),
            ("expected_outcome", "invalid_outcome"), ("description", "too_long")} <= codes(resp)
    assert ("name", "required") in codes(create(api, name="  "))
    assert ("expected_message", "message_requires_error") in codes(create(api, expected_outcome="success", config={"quantity": 1}))


def test_string_pattern_and_choices(api):
    assert ("config.reference", "invalid_value") in codes(
        create(api, operation="unique_constraint", config={"reference": "drop table;"}, expected_outcome="ValidationError", expected_message=""))
    assert ("config.model", "invalid_value") in codes(
        create(api, operation="access_check", config={"model": "ir.config_parameter"}, expected_outcome="AccessError", expected_message=""))


def test_validate_definition_unit():
    clean = validate_definition({**BASE, "name": "  Spaces trimmed  "})
    assert clean["name"] == "Spaces trimmed"
    with pytest.raises(ScenarioValidationError):
        validate_definition({**BASE, "config": "not a dict"})


@pytest.mark.parametrize("operation,config,outcome,status,error", [
    ("required_field", {"field": "name", "provide_value": False}, "ValidationError", "reproduced", "odoo.exceptions.ValidationError"),
    ("required_field", {"field": "name", "provide_value": True}, "success", "passed", None),
    ("record_exists", {"model": "res.partner", "record_id": 1}, "success", "passed", None),
    ("record_exists", {"model": "replay.record", "record_id": 999999}, "MissingError", "reproduced", "odoo.exceptions.MissingError"),
    ("unique_constraint", {"reference": "UQ-1", "duplicate": True}, "ValidationError", "reproduced", "odoo.exceptions.ValidationError"),
    ("access_check", {"model": "replay.secret", "operation": "read", "as_user": "restricted"}, "AccessError", "reproduced", "odoo.exceptions.AccessError"),
    ("access_check", {"model": "replay.record", "operation": "read", "as_user": "restricted"}, "AccessError", "not_reproduced", None),
    ("confirm_document", {"confirmations": 2}, "UserError", "reproduced", "odoo.exceptions.UserError"),
    ("unit_price_calculation", {"quantity": 0, "amount_total": 10}, "ZeroDivisionError", "reproduced", "builtins.ZeroDivisionError"),
    ("unit_price_calculation", {"quantity": 0, "amount_total": 10}, "success", "unexpected_error", "builtins.ZeroDivisionError"),
    ("config_lookup", {"currency": "JPY"}, "KeyError", "reproduced", "builtins.KeyError"),
    ("slow_operation", {"sleep_seconds": 6, "client_timeout": 2}, "replay.ClientTimeout", "reproduced", "replay.ClientTimeout"),
])
def test_execute_custom_scenarios(api, fake_odoo, operation, config, outcome, status, error):
    body = create(api, operation=operation, config=config, expected_outcome=outcome, expected_message="").json()
    run = api.post("/api/runs", json={"scenario_key": body["key"]}).json()
    detail = api.get(f"/api/runs/{run['id']}").json()
    assert detail["status"] == status, detail["verdict_reason"]
    assert detail["error_type"] == error
    assert detail["scenario_source"] == "custom"
    # Sent through the declarative operation endpoint, never run_scenario; client_timeout stays in REPLAY.
    sent = [c for c in fake_odoo.calls if c[0] == "operation"][-1]
    assert sent[1] == operation
    assert "client_timeout" not in sent[2]
    logs = [line["message"] for line in api.get(f"/api/runs/{run['id']}/logs").json()]
    assert f"Invoking replay.lab.engine.run_operation('{operation}')" in logs


def test_runtime_parameter_override_is_validated(api):
    key = create(api).json()["key"]
    assert api.post("/api/runs", json={"scenario_key": key, "params": {"quantity": -2}}).json()["params"] == {"quantity": -2}
    assert api.post("/api/runs", json={"scenario_key": key, "params": {"quantity": 99999}}).status_code == 422
    assert api.post("/api/runs", json={"scenario_key": key, "params": {"evil": 1}}).status_code == 422


def test_execution_history_saved(api):
    body = create(api).json()
    for _ in range(3):
        api.post("/api/runs", json={"scenario_key": body["key"]})
    page = api.get("/api/runs", params={"scenario_key": body["key"]}).json()
    assert page["total"] == 3
    assert all(r["scenario_title"] == BASE["name"] for r in page["items"])
    updated = api.get(f"/api/custom-scenarios/{body['id']}").json()
    assert updated["run_count"] == 3
    assert updated["last_run"]["status"] == "reproduced"


def test_edit_does_not_rewrite_past_runs(api):
    body = create(api).json()
    run_id = api.post("/api/runs", json={"scenario_key": body["key"]}).json()["id"]
    api.put(f"/api/custom-scenarios/{body['id']}", json={**BASE, "name": "Renamed scenario"})
    assert api.get(f"/api/runs/{run_id}").json()["scenario_title"] == BASE["name"]


def test_builtin_scenarios_unaffected(api):
    assert len(api.get("/api/scenarios").json()) == 9
    assert all(s["source"] == "builtin" for s in api.get("/api/scenarios").json())
    run = api.post("/api/runs", json={"scenario_key": "zero_division"}).json()
    detail = api.get(f"/api/runs/{run['id']}").json()
    assert detail["status"] == "reproduced" and detail["scenario_source"] == "builtin"
    assert api.delete("/api/custom-scenarios/zero_division").status_code == 404


def test_cannot_delete_while_running(api, app):
    from app.models import Run, RunStatus
    body = create(api).json()
    with app.state.session_factory() as session:
        session.add(Run(scenario_key=body["key"], params={}, status=RunStatus.RUNNING))
        session.commit()
    assert api.delete(f"/api/custom-scenarios/{body['id']}").status_code == 409
