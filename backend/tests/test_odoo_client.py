import httpx
import pytest

from app.engine import OdooClient, OdooRPCError, TargetTimeout, TargetUnavailable

from .fake_odoo import FakeOdoo


def make_client(transport, password="admin"):
    return OdooClient("http://odoo.test", "replay_lab", "admin", password, transport=transport)


def test_version_and_authenticate():
    fake = FakeOdoo()
    with make_client(fake.transport()) as client:
        assert client.version()["server_version"] == "17.0"
        assert client.authenticate() == 2
        client.authenticate()  # cached
    assert [c[1] for c in fake.calls].count("authenticate") == 1


def test_bad_credentials():
    with make_client(FakeOdoo().transport(), password="wrong") as client:
        with pytest.raises(TargetUnavailable, match="Authentication failed"):
            client.authenticate()


def test_rpc_error_is_parsed():
    with make_client(FakeOdoo().transport()) as client:
        with pytest.raises(OdooRPCError) as info:
            client.execute_kw("replay.lab.engine", "run_scenario", ["zero_division", {}, "c1"])
    err = info.value
    assert err.name == "builtins.ZeroDivisionError"
    assert err.short_name == "ZeroDivisionError"
    assert "Traceback" in err.debug


def test_connection_refused():
    fake = FakeOdoo()
    fake.down = True
    with make_client(fake.transport()) as client:
        with pytest.raises(TargetUnavailable):
            client.version()


def test_timeout_maps_to_target_timeout():
    def handler(request):
        raise httpx.ReadTimeout("slow", request=request)
    with make_client(httpx.MockTransport(handler)) as client:
        with pytest.raises(TargetTimeout):
            client.version()


def test_http_error_status():
    with make_client(httpx.MockTransport(lambda r: httpx.Response(502, text="bad gateway"))) as client:
        with pytest.raises(TargetUnavailable, match="HTTP 502"):
            client.version()


def test_addon_state():
    with make_client(FakeOdoo(addon_state="to install").transport()) as client:
        assert client.addon_state()["state"] == "to install"
    with make_client(FakeOdoo(addon_state="absent").transport()) as client:
        assert client.addon_state() is None
