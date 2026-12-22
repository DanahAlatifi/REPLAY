import json
from datetime import datetime, timezone

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text

from app.analysis import ProviderConfig
from app.db import migrate
from app.main import create_app
from app.models import Run, RunStatus

SECTIONS = ("incident_summary", "root_cause", "evidence", "suggested_fixes", "verification_steps", "confidence")


def run_and_analyze(api, key, params=None, lang="en"):
    run = api.post("/api/runs", json={"scenario_key": key, "params": params or {}}).json()
    resp = api.post(f"/api/runs/{run['id']}/analysis", json={"lang": lang})
    assert resp.status_code == 201, resp.text
    return run["id"], resp.json()


# ------------------------------------------------------------ limited mode
def test_provider_endpoint_without_configuration(api):
    body = api.get("/api/analysis/provider").json()
    assert body == {"mode": "rules", "configured": False, "provider": None, "model": None,
                    "requested_provider": "none", "problem": None}


def test_rules_mode_is_labelled_and_complete(api):
    _, a = run_and_analyze(api, "zero_division")
    assert a["mode"] == "rules" and a["provider"] is None and a["fallback_reason"] is None
    for section in SECTIONS:
        assert a[section]
    assert any("No AI model was used" in x for x in a["limitations"])
    assert all(f["applied"] is False for f in a["suggested_fixes"])
    assert a["resolved"] is False
    assert a["verification"]["state"] == "unverified"


@pytest.fixture
def custom(api):
    def make(operation, config, outcome):
        return api.post("/api/custom-scenarios", json={
            "name": f"Custom {operation}", "category": "Data integrity", "operation": operation,
            "config": config, "expected_outcome": outcome}).json()["key"]
    return make


def test_unique_violation_analysis(api, custom):
    key = custom("unique_constraint", {"reference": "UQ-7", "duplicate": True}, "ValidationError")
    _, a = run_and_analyze(api, key)
    assert a["root_cause"]["status"] == "confirmed"
    assert "replay_record_reference_unique" in a["root_cause"]["statement"]
    assert a["confidence"]["level"] == "high"
    assert any("Key (reference)=(UQ-7)" in (e["quote"] or "") for e in a["evidence"])
    assert any(t["target"].startswith("replay_record_reference_unique") for t in a["attention"])


def test_not_null_analysis(api, custom):
    key = custom("required_field", {"field": "reference", "provide_value": False}, "ValidationError")
    _, a = run_and_analyze(api, key)
    assert a["root_cause"]["status"] == "confirmed"
    assert "reference" in a["root_cause"]["statement"]


def test_zero_division_points_to_code_line(api, custom):
    key = custom("unit_price_calculation", {"quantity": 0, "amount_total": 10}, "ZeroDivisionError")
    _, a = run_and_analyze(api, key)
    assert "replay_lab/models/replay_record.py:52 in average_unit_price" in a["root_cause"]["statement"]
    assert "self.quantity" in a["root_cause"]["explanation"]
    files = [t for t in a["attention"] if t["kind"] == "file"]
    assert files and files[0]["target"] == "replay_lab/models/replay_record.py" and files[0]["status"] == "confirmed"


def test_access_error_analysis(api, custom):
    key = custom("access_check", {"model": "replay.secret", "operation": "read", "as_user": "restricted"}, "AccessError")
    _, a = run_and_analyze(api, key)
    assert "replay.secret" in a["root_cause"]["statement"]
    assert a["attention"][0]["status"] == "hypothesis"  # the CSV file is inferred, not in the evidence


def test_passed_run_has_no_incident(api):
    _, a = run_and_analyze(api, "baseline_healthcheck")
    assert a["root_cause"]["status"] == "confirmed" and "No incident" in a["root_cause"]["statement"]
    assert a["verification"]["state"] == "not_applicable"


def test_not_reproduced_is_a_hypothesis_and_cites_history(api):
    api.post("/api/runs", json={"scenario_key": "key_error", "params": {"currency": "JPY"}})
    _, a = run_and_analyze(api, "key_error", {"currency": "USD"})
    assert a["run_status"] == "not_reproduced"
    assert a["root_cause"]["status"] == "hypothesis"
    assert any(e["source"] == "history" for e in a["evidence"])


def test_infra_error_analysis(api, fake_odoo):
    fake_odoo.down = True
    _, a = run_and_analyze(api, "zero_division")
    assert a["run_status"] == "infra_error"
    assert a["root_cause"]["status"] == "confirmed"
    assert "not reachable" in a["root_cause"]["statement"]


def test_unknown_cause_is_not_invented(api, fake_odoo):
    fake_odoo.overrides["access_error"] = ("builtins.RecursionError", "maximum recursion depth exceeded")
    _, a = run_and_analyze(api, "access_error")
    assert a["run_status"] == "unexpected_error"
    assert a["root_cause"]["status"] == "unknown"
    assert a["confidence"]["level"] == "low"


def test_arabic_analysis_keeps_technical_text(api, custom):
    key = custom("unique_constraint", {"reference": "UQ-8", "duplicate": True}, "ValidationError")
    _, a = run_and_analyze(api, key, lang="ar")
    assert a["lang"] == "ar"
    assert "انتهكت" in a["root_cause"]["statement"]
    assert "replay_record_reference_unique" in a["root_cause"]["statement"]
    assert any("Key (reference)=(UQ-8)" in (e["quote"] or "") for e in a["evidence"])
    assert any("دون استخدام أي نموذج" in x for x in a["limitations"])


def test_latest_analysis_prefers_language(api):
    run_id, _ = run_and_analyze(api, "zero_division", lang="en")
    api.post(f"/api/runs/{run_id}/analysis", json={"lang": "ar"})
    assert api.get(f"/api/runs/{run_id}/analysis", params={"lang": "ar"}).json()["lang"] == "ar"
    assert api.get(f"/api/runs/{run_id}/analysis", params={"lang": "en"}).json()["lang"] == "en"
    assert api.get("/api/runs/missing/analysis").status_code == 404


def test_cannot_analyse_running_run(api, app):
    with app.state.session_factory() as session:
        session.add(Run(id="active1", scenario_key="zero_division", params={}, status=RunStatus.RUNNING))
        session.commit()
    assert api.post("/api/runs/active1/analysis", json={"lang": "en"}).status_code == 409
    assert api.post("/api/runs/x/analysis", json={"lang": "fr"}).status_code == 422


def test_no_analysis_yet_returns_404(api):
    run = api.post("/api/runs", json={"scenario_key": "zero_division"}).json()
    assert api.get(f"/api/runs/{run['id']}/analysis").status_code == 404


# ------------------------------------------------------- verification flow
def test_verification_requires_successful_replay(api, fake_odoo):
    first = api.post("/api/runs", json={"scenario_key": "zero_division"}).json()["id"]
    assert api.get(f"/api/runs/{first}/verification").json()["state"] == "unverified"

    still = api.post(f"/api/runs/{first}/replay").json()["id"]
    v = api.get(f"/api/runs/{first}/verification").json()
    assert v["state"] == "still_failing" and v["run_id"] == still

    fake_odoo.overrides["zero_division"] = None  # the defect is fixed in the target
    fixed = api.post(f"/api/runs/{still}/replay").json()["id"]
    v = api.get(f"/api/runs/{first}/verification").json()
    assert v["state"] == "verified" and v["run_id"] == fixed  # found through the replay chain
    a = api.post(f"/api/runs/{first}/analysis", json={"lang": "en"}).json()
    assert a["resolved"] is True and a["verification"]["state"] == "verified"


def test_inconclusive_verification(api, fake_odoo):
    first = api.post("/api/runs", json={"scenario_key": "zero_division"}).json()["id"]
    fake_odoo.down = True
    api.post(f"/api/runs/{first}/replay")
    assert api.get(f"/api/runs/{first}/verification").json()["state"] == "inconclusive"


# --------------------------------------------------------------- AI mode
def anthropic_transport(payload, status=200, capture=None):
    def handler(request: httpx.Request):
        if capture is not None:
            capture.append(request)
        if isinstance(payload, Exception):
            raise payload
        body = {"content": [{"type": "text", "text": payload if isinstance(payload, str) else json.dumps(payload)}]}
        return httpx.Response(status, json=body)
    return httpx.MockTransport(handler)


@pytest.fixture
def ai_api(settings, client_factory):
    def make(payload, status=200, capture=None):
        cfg = ProviderConfig(provider="anthropic", api_key="sk-test-SECRET", model="claude-sonnet-5-5", base_url=None, timeout=5)
        app = create_app(settings, client_factory=client_factory, analysis_config=cfg,
                         analysis_transport=anthropic_transport(payload, status, capture))
        app.state.executor.evidence_delay = 0
        return TestClient(app)
    return make


GOOD_AI = {
    "incident_summary": "The unit price computation divided by zero.",
    "root_cause": {"statement": "average_unit_price divides by quantity without a zero guard.", "status": "confirmed",
                   "explanation": "quantity was 0."},
    "evidence": [
        {"label": "Code", "detail": "Division line", "source": "server_traceback",
         "quote": "return self.amount_total / self.quantity", "status": "confirmed"},
        {"label": "Invented", "detail": "Made-up log", "source": "log",
         "quote": "database disk is full", "status": "confirmed"},
    ],
    "suggested_fixes": [{"title": "Guard quantity", "detail": "Return 0.0 when quantity is 0.", "applied": True}],
    "attention": [{"target": "replay_lab/models/replay_record.py", "kind": "file", "reason": "Division"},
                  {"target": "controllers/main.py", "kind": "file", "reason": "Guess"}],
    "verification_steps": ["Replay the scenario and expect not_reproduced."],
    "confidence": {"level": "high", "rationale": "Traceback shows the line."},
    "limitations": [],
}


def test_ai_analysis_with_guardrails(ai_api, custom):
    capture = []
    with ai_api(GOOD_AI, capture=capture) as api:
        assert api.get("/api/analysis/provider").json() == {
            "mode": "ai", "configured": True, "provider": "anthropic", "model": "claude-sonnet-5-5",
            "requested_provider": "anthropic", "problem": None}
        key = api.post("/api/custom-scenarios", json={"name": "Zero qty", "category": "Code defect",
                                                      "operation": "unit_price_calculation",
                                                      "config": {"quantity": 0, "amount_total": 5},
                                                      "expected_outcome": "ZeroDivisionError"}).json()["key"]
        _, a = run_and_analyze(api, key)
    assert a["mode"] == "ai" and a["provider"] == "anthropic" and a["model"] == "claude-sonnet-5-5"
    real, invented = a["evidence"]
    assert real["status"] == "confirmed" and real["quote_verified"] is True
    assert invented["status"] == "hypothesis" and invented["quote_verified"] is False  # not in the evidence
    assert a["suggested_fixes"][0]["applied"] is False  # model claimed True; REPLAY never applies fixes
    targets = {t["target"]: t["status"] for t in a["attention"]}
    assert targets == {"replay_lab/models/replay_record.py": "confirmed", "controllers/main.py": "hypothesis"}
    assert a["resolved"] is False
    assert "quote_not_found" in a["guardrail_notes"]
    # API key sent only in the provider header, never returned.
    assert capture[0].headers["x-api-key"] == "sk-test-SECRET"
    assert "SECRET" not in json.dumps(a)
    sent = json.loads(capture[0].content)
    assert "return self.amount_total / self.quantity" in sent["messages"][0]["content"]


def test_ai_confirmed_root_cause_without_verified_evidence_is_downgraded(ai_api):
    bad = {**GOOD_AI, "evidence": [{"label": "x", "detail": "x", "source": "log", "quote": "not in evidence", "status": "confirmed"}]}
    with ai_api(bad) as api:
        _, a = run_and_analyze(api, "zero_division")
    assert a["root_cause"]["status"] == "hypothesis"
    assert a["confidence"]["level"] == "medium"
    assert "root_cause_downgraded" in a["guardrail_notes"]


@pytest.mark.parametrize("payload,status,reason", [
    (GOOD_AI, 500, "HTTP 500"),
    (GOOD_AI, 401, "HTTP 401"),
    (httpx.ReadTimeout("slow"), 200, "timed out"),
    (httpx.ConnectError("refused"), 200, "network error"),
    ("I think it is probably the database.", 200, "invalid response"),
])
def test_unavailable_provider_falls_back_to_labelled_rules(ai_api, payload, status, reason):
    with ai_api(payload, status) as api:
        _, a = run_and_analyze(api, "zero_division")
    assert a["mode"] == "rules"
    assert reason in a["fallback_reason"]
    assert "SECRET" not in json.dumps(a)
    assert any("No AI model was used" in x for x in a["limitations"])


def test_misconfigured_provider_reports_problem(settings, client_factory):
    cfg = ProviderConfig(provider="anthropic", api_key=None, model=None, base_url=None, timeout=5)
    with TestClient(create_app(settings, client_factory=client_factory, analysis_config=cfg)) as api:
        body = api.get("/api/analysis/provider").json()
    assert body["mode"] == "rules" and body["problem"] == "ANALYSIS_API_KEY is not set"


def test_openai_compatible_provider(settings, client_factory):
    def handler(request):
        assert request.url.path == "/v1/chat/completions"
        return httpx.Response(200, json={"choices": [{"message": {"content": "```json\n" + json.dumps(GOOD_AI) + "\n```"}}]})
    cfg = ProviderConfig(provider="openai_compatible", api_key=None, model="local-model",
                         base_url="http://llm.local/v1", timeout=5)
    app = create_app(settings, client_factory=client_factory, analysis_config=cfg, analysis_transport=httpx.MockTransport(handler))
    app.state.executor.evidence_delay = 0
    with TestClient(app) as api:
        _, a = run_and_analyze(api, "zero_division")
    assert a["mode"] == "ai" and a["provider"] == "openai_compatible" and a["model"] == "local-model"


# --------------------------------------------------------------- migration
def test_migration_adds_new_columns_to_v1_database(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'v1.db'}")
    with engine.begin() as conn:  # the v1.0 table, without the new columns
        conn.execute(text("CREATE TABLE replay_runs (id VARCHAR(32) PRIMARY KEY, scenario_key VARCHAR(64), status VARCHAR(32))"))
        conn.execute(text("INSERT INTO replay_runs VALUES ('old1', 'zero_division', 'reproduced')"))
    assert set(migrate(engine)) == {"replay_runs.scenario_source", "replay_runs.scenario_snapshot"}
    cols = {c["name"] for c in inspect(engine).get_columns("replay_runs")}
    assert {"scenario_source", "scenario_snapshot"} <= cols
    assert migrate(engine) == []  # idempotent
    with engine.connect() as conn:
        assert conn.execute(text("SELECT status FROM replay_runs")).scalar() == "reproduced"


def test_report_includes_analysis_and_verification(api):
    run_id, _ = run_and_analyze(api, "zero_division")
    report = api.get(f"/api/runs/{run_id}/report").json()
    assert report["analysis"]["mode"] == "rules"
    assert report["verification"]["state"] == "unverified"
    md = api.get(f"/api/runs/{run_id}/report", params={"format": "markdown"}).text
    assert "## Root cause analysis" in md and "Limited diagnostic mode" in md
    assert "Suggested fixes (not applied)" in md


# ------------------------------------------- runs that ended with an unexpected error
def _custom(api, provide_value=False, outcome="ValidationError"):
    body = api.post("/api/custom-scenarios", json={
        "name": "Required field", "description": "", "purpose": "", "category": "Data integrity", "severity": "low",
        "operation": "required_field", "config": {"field": "name", "provide_value": provide_value},
        "expected_outcome": outcome}).json()
    return body["key"]


def _break_operations(fake_odoo, monkeypatch, name="builtins.AttributeError"):
    monkeypatch.setattr(fake_odoo, "_operation",
                        lambda req_id, request, op, p, corr: fake_odoo._error(req_id, name, "method does not exist"))


@pytest.mark.parametrize("provide_value,outcome,final", [(False, "ValidationError", "reproduced"), (True, "success", "passed")])
def test_unexpected_error_is_verified_by_the_expected_result(api, fake_odoo, monkeypatch, provide_value, outcome, final):
    key = _custom(api, provide_value, outcome)
    with monkeypatch.context() as m:
        _break_operations(fake_odoo, m)
        first = api.post("/api/runs", json={"scenario_key": key}).json()["id"]
        assert api.get(f"/api/runs/{first}").json()["status"] == "unexpected_error"
        assert api.get(f"/api/runs/{first}/verification").json()["state"] == "unverified"
        api.post(f"/api/runs/{first}/replay")
        assert api.get(f"/api/runs/{first}/verification").json()["state"] == "still_failing"
        steps = api.post(f"/api/runs/{first}/analysis", json={"lang": "en"}).json()["verification_steps"]
        assert any("gives the expected result" in s for s in steps)
        assert not any("Not reproduced" in s for s in steps)
        _break_operations(fake_odoo, m, "builtins.TypeError")  # a different failure proves nothing
        api.post(f"/api/runs/{first}/replay")
        assert api.get(f"/api/runs/{first}/verification").json()["state"] == "inconclusive"
    fixed = api.post(f"/api/runs/{first}/replay").json()["id"]
    assert api.get(f"/api/runs/{fixed}").json()["status"] == final
    assert api.get(f"/api/runs/{first}/verification").json()["state"] == "verified"


def test_replaying_a_deleted_custom_scenario_is_gone(api):
    key = _custom(api)
    run_id = api.post("/api/runs", json={"scenario_key": key}).json()["id"]
    assert api.delete(f"/api/custom-scenarios/{key.split(':')[1]}").status_code == 204
    resp = api.post(f"/api/runs/{run_id}/replay")
    assert resp.status_code == 410 and "was deleted" in resp.json()["detail"]
    assert api.get(f"/api/runs/{run_id}").status_code == 200
