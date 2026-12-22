import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import init_db
from app.engine import OdooClient
from app.main import create_app

from .fake_odoo import FakeOdoo


@pytest.fixture
def fake_odoo():
    return FakeOdoo()


@pytest.fixture
def settings(tmp_path):
    s = Settings()
    s.database_url = f"sqlite:///{tmp_path / 'replay-test.db'}"
    s.odoo_url = "http://odoo.test:8069"
    s.cors_origins = ["http://localhost:5173"]
    return s


@pytest.fixture
def client_factory(fake_odoo, settings):
    def factory(timeout=None):
        return OdooClient(settings.odoo_url, settings.odoo_db, settings.odoo_user, settings.odoo_password,
                          timeout=timeout or 30, transport=fake_odoo.transport())
    return factory


@pytest.fixture
def app(settings, client_factory):
    application = create_app(settings, client_factory=client_factory)
    application.state.executor.evidence_delay = 0
    init_db(application.state.engine)
    return application


@pytest.fixture
def api(app):
    with TestClient(app) as test_client:
        yield test_client
