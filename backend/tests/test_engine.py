import pytest

from app.engine.executor import Observation, evaluate
from app.models import Run, RunStatus
from app.scenarios import get_scenario


@pytest.mark.parametrize("key,obs,expected", [
    ("baseline_healthcheck", Observation(), RunStatus.PASSED),
    ("baseline_healthcheck", Observation("builtins.KeyError", "x"), RunStatus.UNEXPECTED_ERROR),
    ("zero_division", Observation("builtins.ZeroDivisionError", "float division by zero"), RunStatus.REPRODUCED),
    ("zero_division", Observation(), RunStatus.NOT_REPRODUCED),
    ("zero_division", Observation("odoo.exceptions.UserError", "nope"), RunStatus.UNEXPECTED_ERROR),
    ("user_error", Observation("odoo.exceptions.UserError", "Record X is already confirmed."), RunStatus.REPRODUCED),
    ("user_error", Observation("odoo.exceptions.UserError", "Something else"), RunStatus.UNEXPECTED_ERROR),
    ("slow_operation", Observation("replay.ClientTimeout", "No response"), RunStatus.REPRODUCED),
])
def test_evaluate(key, obs, expected):
    status, reason = evaluate(get_scenario(key), obs)
    assert status == expected
    assert reason


def _run(app, key, params=None):
    scenario = get_scenario(key)
    with app.state.session_factory() as session:
        run = Run(scenario_key=key, params=scenario.validate_params(params or {}))
        session.add(run)
        session.commit()
        run_id = run.id
    app.state.executor.execute(run_id)
    with app.state.session_factory() as session:
        run = session.get(Run, run_id)
        _ = run.logs  # load
        return run


@pytest.mark.parametrize("key,status", [
    ("baseline_healthcheck", RunStatus.PASSED),
    ("validation_error", RunStatus.REPRODUCED),
    ("unique_constraint", RunStatus.REPRODUCED),
    ("access_error", RunStatus.REPRODUCED),
    ("missing_record", RunStatus.REPRODUCED),
    ("user_error", RunStatus.REPRODUCED),
    ("zero_division", RunStatus.REPRODUCED),
    ("key_error", RunStatus.REPRODUCED),
])
def test_executor_reproduces_every_scenario(app, key, status):
    run = _run(app, key)
    assert run.status == status, run.verdict_reason
    assert run.finished_at is not None and run.duration_ms is not None
    assert run.odoo_version == "17.0"
    assert any("Verdict" in log.message for log in run.logs)


def test_executor_failure_details_and_evidence(app):
    run = _run(app, "zero_division")
    assert run.error_type == "builtins.ZeroDivisionError"
    assert "Traceback" in run.traceback
    assert run.server_evidence["exception_type"] == "builtins.ZeroDivisionError"


def test_key_error_not_reproduced_with_configured_currency(app):
    run = _run(app, "key_error", {"currency": "USD"})
    assert run.status == RunStatus.NOT_REPRODUCED
    assert run.result["status"] == "ok"


def test_slow_operation_timeout_and_no_timeout(app):
    assert _run(app, "slow_operation", {"sleep_seconds": 6, "client_timeout": 2}).status == RunStatus.REPRODUCED
    assert _run(app, "slow_operation", {"sleep_seconds": 1, "client_timeout": 5}).status == RunStatus.NOT_REPRODUCED


def test_target_down_is_infra_error(app, fake_odoo):
    fake_odoo.down = True
    run = _run(app, "zero_division")
    assert run.status == RunStatus.INFRA_ERROR
    assert "Cannot reach Odoo" in run.verdict_reason


def test_addon_missing_is_infra_error(app, fake_odoo):
    fake_odoo.addon_state = "uninstalled"
    run = _run(app, "zero_division")
    assert run.status == RunStatus.INFRA_ERROR
    assert "not installed" in run.verdict_reason


def test_wrong_error_is_unexpected(app, fake_odoo):
    fake_odoo.overrides["access_error"] = ("odoo.exceptions.UserError", "different failure")
    assert _run(app, "access_error").status == RunStatus.UNEXPECTED_ERROR


def test_fixed_bug_is_not_reproduced(app, fake_odoo):
    fake_odoo.overrides["zero_division"] = None  # e.g. after a patch is deployed
    assert _run(app, "zero_division").status == RunStatus.NOT_REPRODUCED
