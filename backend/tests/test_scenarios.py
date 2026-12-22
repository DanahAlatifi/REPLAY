import pytest

from app.scenarios import SCENARIOS, ParamError, get_scenario

ADDON_CODES = {
    "baseline_healthcheck", "validation_error", "unique_constraint", "access_error", "missing_record",
    "user_error", "zero_division", "key_error", "slow_operation",
}


def test_allowlist_matches_addon_handlers():
    assert set(SCENARIOS) == ADDON_CODES


def test_defaults_are_valid_for_every_scenario():
    for scenario in SCENARIOS.values():
        clean = scenario.validate_params({})
        assert set(clean) == {p.name for p in scenario.params}


def test_unknown_parameters_rejected():
    with pytest.raises(ParamError, match="Unknown parameter"):
        get_scenario("validation_error").validate_params({"quantity": -1, "sql": "DROP TABLE"})


@pytest.mark.parametrize("value", [0, 5, -1001, "abc", 1.5, True, None])
def test_int_bounds_and_types(value):
    with pytest.raises(ParamError):
        get_scenario("validation_error").validate_params({"quantity": value})


def test_int_coercion_from_string():
    assert get_scenario("validation_error").validate_params({"quantity": "-7"}) == {"quantity": -7}


def test_choice_validation():
    sc = get_scenario("key_error")
    assert sc.validate_params({"currency": "JPY"}) == {"currency": "JPY"}
    with pytest.raises(ParamError):
        sc.validate_params({"currency": "BTC"})


@pytest.mark.parametrize("ref", ["ab", "lower-case", "X" * 21, "DROP;TABLE", 12])
def test_pattern_validation(ref):
    with pytest.raises(ParamError):
        get_scenario("unique_constraint").validate_params({"reference": ref})


def test_to_dict_is_serialisable():
    data = get_scenario("slow_operation").to_dict()
    assert data["params"][0]["name"] == "sleep_seconds"
    assert data["expected_error"] == "replay.ClientTimeout"
