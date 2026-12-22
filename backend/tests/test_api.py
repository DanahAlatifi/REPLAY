from datetime import datetime, timezone

from app.main import _recover_interrupted_runs
from app.models import Run, RunStatus


def test_health(api):
    body = api.get("/api/health").json()
    assert body == {"status": "ok", "version": "1.0.0", "database": "ok"}


def test_target_status(api):
    body = api.get("/api/target").json()
    assert body["reachable"] and body["authenticated"]
    assert body["server_version"] == "17.0"
    assert body["addon_state"] == "installed"


def test_target_status_down(api, fake_odoo):
    fake_odoo.down = True
    body = api.get("/api/target").json()
    assert body["reachable"] is False
    assert "Cannot reach Odoo" in body["error"]


def test_scenarios(api):
    items = api.get("/api/scenarios").json()
    assert len(items) == 9
    assert api.get("/api/scenarios/zero_division").json()["expected_error"] == "ZeroDivisionError"
    assert api.get("/api/scenarios/nope").status_code == 404


def test_create_run_and_fetch(api):
    resp = api.post("/api/runs", json={"scenario_key": "validation_error", "params": {"quantity": -9}})
    assert resp.status_code == 202
    run_id = resp.json()["id"]
    # TestClient executes background tasks before returning.
    run = api.get(f"/api/runs/{run_id}").json()
    assert run["status"] == "reproduced"
    assert run["params"] == {"quantity": -9}
    assert run["error_type"] == "odoo.exceptions.ValidationError"
    assert run["scenario_title"] == "Constraint validation failure"

    logs = api.get(f"/api/runs/{run_id}/logs").json()
    assert logs[0]["message"] == "Run queued"
    assert any(log["source"] == "odoo" for log in logs)
    newer = api.get(f"/api/runs/{run_id}/logs", params={"after_id": logs[-2]["id"]}).json()
    assert len(newer) == 1


def test_rejects_non_allowlisted_scenario(api):
    resp = api.post("/api/runs", json={"scenario_key": "os_system", "params": {}})
    assert resp.status_code == 422
    assert "not allowlisted" in resp.json()["detail"]


def test_rejects_bad_params(api):
    resp = api.post("/api/runs", json={"scenario_key": "validation_error", "params": {"quantity": 3}})
    assert resp.status_code == 422
    resp = api.post("/api/runs", json={"scenario_key": "validation_error", "params": {"extra": 1}})
    assert resp.status_code == 422


def test_list_filter_pagination(api):
    for key in ["zero_division", "zero_division", "baseline_healthcheck"]:
        api.post("/api/runs", json={"scenario_key": key})
    page = api.get("/api/runs", params={"limit": 2}).json()
    assert page["total"] == 3 and len(page["items"]) == 2
    assert api.get("/api/runs", params={"status": "passed"}).json()["total"] == 1
    assert api.get("/api/runs", params={"scenario_key": "zero_division"}).json()["total"] == 2
    assert api.get("/api/runs", params={"status": "bogus"}).status_code == 422


def test_report_json_and_markdown(api):
    run_id = api.post("/api/runs", json={"scenario_key": "zero_division"}).json()["id"]
    report = api.get(f"/api/runs/{run_id}/report").json()
    assert report["run"]["status"] == "reproduced"
    assert report["observed"]["error_type"] == "builtins.ZeroDivisionError"
    assert report["reproduce"]["api"]["body"]["scenario_key"] == "zero_division"
    assert report["timeline"]

    md = api.get(f"/api/runs/{run_id}/report", params={"format": "markdown"})
    assert md.status_code == 200
    assert md.headers["content-type"].startswith("text/markdown")
    assert "# REPLAY execution report" in md.text
    assert "attachment" in md.headers["content-disposition"]


def test_replay_and_delete(api):
    original = api.post("/api/runs", json={"scenario_key": "key_error", "params": {"currency": "JPY"}}).json()
    replay = api.post(f"/api/runs/{original['id']}/replay").json()
    assert replay["replay_of"] == original["id"]
    assert replay["params"] == {"currency": "JPY"}
    assert api.delete(f"/api/runs/{original['id']}").status_code == 204
    assert api.get(f"/api/runs/{original['id']}").status_code == 404
    assert api.post("/api/runs/missing/replay").status_code == 404


def test_cannot_delete_active_run(api, app):
    with app.state.session_factory() as session:
        run = Run(scenario_key="zero_division", params={}, status=RunStatus.RUNNING)
        session.add(run)
        session.commit()
        run_id = run.id
    assert api.delete(f"/api/runs/{run_id}").status_code == 409


def test_stats(api):
    api.post("/api/runs", json={"scenario_key": "zero_division"})
    api.post("/api/runs", json={"scenario_key": "key_error", "params": {"currency": "USD"}})
    api.post("/api/runs", json={"scenario_key": "baseline_healthcheck"})
    stats = api.get("/api/stats").json()
    assert stats["total_runs"] == 3
    assert stats["by_status"]["reproduced"] == 1
    assert stats["by_status"]["not_reproduced"] == 1
    assert stats["reproduction_rate"] == 0.5
    assert stats["scenario_count"] == 9


def test_recover_interrupted_runs(app, api):
    with app.state.session_factory() as session:
        session.add(Run(id="stuck", scenario_key="zero_division", params={}, status=RunStatus.RUNNING,
                        started_at=datetime.now(timezone.utc)))
        session.commit()
    _recover_interrupted_runs(app.state.session_factory)
    run = api.get("/api/runs/stuck").json()
    assert run["status"] == "infra_error"
    assert "Interrupted" in run["verdict_reason"]


def test_cors_header(api):
    resp = api.get("/api/health", headers={"Origin": "http://localhost:5173"})
    assert resp.headers["access-control-allow-origin"] == "http://localhost:5173"


def test_environment_all_up(api):
    body = api.get("/api/environment").json()
    services = {s["key"]: s for s in body["services"]}
    assert set(services) == {"api", "database", "odoo"}
    assert services["api"]["status"] == "up"
    assert services["database"]["status"] == "up"
    assert services["database"]["engine"] == "sqlite"
    assert services["odoo"]["status"] == "up"
    assert services["odoo"]["version"] == "17.0"
    assert services["odoo"]["addon_state"] == "installed"
    assert body["checked_at"]


def test_environment_odoo_down_is_never_up(api, fake_odoo):
    fake_odoo.down = True
    odoo = {s["key"]: s for s in api.get("/api/environment").json()["services"]}["odoo"]
    assert odoo["status"] == "down"
    assert "Cannot reach Odoo" in odoo["error"]


def test_environment_addon_missing_is_degraded(api, fake_odoo):
    fake_odoo.addon_state = "uninstalled"
    odoo = {s["key"]: s for s in api.get("/api/environment").json()["services"]}["odoo"]
    assert odoo["status"] == "degraded"
    assert odoo["addon_state"] == "uninstalled"


def test_environment_bad_credentials_is_degraded(api, fake_odoo):
    fake_odoo.password = "something-else"
    odoo = {s["key"]: s for s in api.get("/api/environment").json()["services"]}["odoo"]
    assert odoo["status"] == "degraded"
    assert "Authentication failed" in odoo["error"]
