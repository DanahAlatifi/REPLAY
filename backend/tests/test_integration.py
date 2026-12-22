"""Live tests against a real Odoo 17 running replay_lab.

Skipped unless REPLAY_INTEGRATION=1. With the Docker stack up:

    $env:REPLAY_INTEGRATION = "1"; $env:ODOO_URL = "http://localhost:8069"; pytest -m integration
"""

import os

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(os.getenv("REPLAY_INTEGRATION") != "1", reason="set REPLAY_INTEGRATION=1 to run"),
]

EXPECTED = {
    "baseline_healthcheck": "passed",
    "validation_error": "reproduced",
    "unique_constraint": "reproduced",
    "access_error": "reproduced",
    "missing_record": "reproduced",
    "user_error": "reproduced",
    "zero_division": "reproduced",
    "key_error": "reproduced",
}


@pytest.fixture(scope="module")
def live_api(tmp_path_factory):
    settings = Settings()
    settings.database_url = f"sqlite:///{tmp_path_factory.mktemp('live') / 'live.db'}"
    with TestClient(create_app(settings)) as client:
        yield client


def test_target_ready(live_api):
    status = live_api.get("/api/target").json()
    assert status["reachable"], status
    assert status["server_version"].startswith("17")
    assert status["addon_state"] == "installed"


@pytest.mark.parametrize("key,status", sorted(EXPECTED.items()))
def test_live_scenario(live_api, key, status):
    run = live_api.post("/api/runs", json={"scenario_key": key}).json()
    detail = live_api.get(f"/api/runs/{run['id']}").json()
    assert detail["status"] == status, detail["verdict_reason"]
    if status == "reproduced":
        assert detail["server_evidence"]["status"] == "failed"


def test_live_timeout(live_api):
    run = live_api.post("/api/runs", json={
        "scenario_key": "slow_operation", "params": {"sleep_seconds": 3, "client_timeout": 1},
    }).json()
    assert live_api.get(f"/api/runs/{run['id']}").json()["status"] == "reproduced"


def test_live_not_reproduced(live_api):
    run = live_api.post("/api/runs", json={"scenario_key": "key_error", "params": {"currency": "EUR"}}).json()
    assert live_api.get(f"/api/runs/{run['id']}").json()["status"] == "not_reproduced"


LIVE_OPS = [
    ("required_field", {"field": "name", "provide_value": False}, "ValidationError", "reproduced"),
    ("record_exists", {"model": "res.partner", "record_id": 1}, "success", "passed"),
    ("record_exists", {"model": "replay.record", "record_id": 1999999999}, "MissingError", "reproduced"),
    ("unique_constraint", {"reference": "LIVE-UQ", "duplicate": True}, "ValidationError", "reproduced"),
    ("access_check", {"model": "replay.secret", "operation": "read", "as_user": "restricted"}, "AccessError", "reproduced"),
    ("confirm_document", {"confirmations": 2}, "UserError", "reproduced"),
    ("quantity_constraint", {"quantity": -2}, "ValidationError", "reproduced"),
    ("unit_price_calculation", {"quantity": 0, "amount_total": 50}, "ZeroDivisionError", "reproduced"),
    ("config_lookup", {"currency": "SAR"}, "KeyError", "reproduced"),
    ("slow_operation", {"sleep_seconds": 3, "client_timeout": 1}, "replay.ClientTimeout", "reproduced"),
]


@pytest.mark.parametrize("operation,config,outcome,status", LIVE_OPS)
def test_live_custom_scenario(live_api, operation, config, outcome, status):
    created = live_api.post("/api/custom-scenarios", json={
        "name": f"Live {operation}", "category": "Data integrity", "operation": operation,
        "config": config, "expected_outcome": outcome})
    assert created.status_code == 201, created.text
    key = created.json()["key"]
    run = live_api.post("/api/runs", json={"scenario_key": key}).json()
    detail = live_api.get(f"/api/runs/{run['id']}").json()
    assert detail["status"] == status, detail["verdict_reason"]
    if status == "reproduced" and outcome != "replay.ClientTimeout":
        assert detail["server_evidence"]["status"] == "failed"
    analysis = live_api.post(f"/api/runs/{run['id']}/analysis", json={"lang": "en"}).json()
    assert analysis["mode"] == "rules" and analysis["root_cause"]["statement"]
    assert analysis["root_cause"]["status"] in ("confirmed", "hypothesis")
    assert live_api.delete(f"/api/custom-scenarios/{created.json()['id']}").status_code == 204


def test_live_analysis_of_real_tracebacks(live_api):
    created = live_api.post("/api/custom-scenarios", json={
        "name": "Live unique", "category": "Data integrity", "operation": "unique_constraint",
        "config": {"reference": "LIVE-UQ2", "duplicate": True}, "expected_outcome": "ValidationError"}).json()
    run = live_api.post("/api/runs", json={"scenario_key": created["key"]}).json()
    a = live_api.post(f"/api/runs/{run['id']}/analysis", json={"lang": "ar"}).json()
    assert a["root_cause"]["status"] == "confirmed"
    assert "replay_record_reference_unique" in a["root_cause"]["statement"]
    zero = live_api.post("/api/runs", json={"scenario_key": "zero_division"}).json()
    z = live_api.post(f"/api/runs/{zero['id']}/analysis", json={"lang": "en"}).json()
    assert "replay_record.py" in z["root_cause"]["statement"]
    assert any(t["kind"] == "file" and t["status"] == "confirmed" for t in z["attention"])
