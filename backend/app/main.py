import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select

from . import __version__
from .analysis import ProviderConfig, build_provider
from .api.routes import router
from .config import Settings
from .db import init_db, make_engine, make_session_factory
from .engine import OdooClient, ReplayExecutor
from .models import Run, RunLog, RunStatus


def _recover_interrupted_runs(session_factory) -> None:
    """Runs left queued/running by a previous process can never finish: close them."""
    with session_factory() as session:
        stale = session.scalars(select(Run).where(Run.status.in_(RunStatus.ACTIVE))).all()
        for run in stale:
            run.status = RunStatus.INFRA_ERROR
            run.verdict_reason = "Interrupted: the backend restarted before the run finished."
            run.finished_at = datetime.now(timezone.utc)
            session.add(RunLog(run_id=run.id, level="ERROR", source="engine",
                               message="Run interrupted by backend restart"))
        session.commit()


def create_app(settings: Settings | None = None, client_factory=None, init_database: bool = True,
               analysis_config: ProviderConfig | None = None, analysis_transport=None) -> FastAPI:
    settings = settings or Settings()
    logging.basicConfig(level=settings.log_level.upper(),
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    engine = make_engine(settings.database_url)
    session_factory = make_session_factory(engine)

    def default_client_factory(timeout: float | None = None):
        return OdooClient(settings.odoo_url, settings.odoo_db, settings.odoo_user, settings.odoo_password,
                          timeout=timeout or settings.odoo_timeout)

    run_client_factory = client_factory or default_client_factory
    probe_factory = client_factory or (lambda: default_client_factory(5.0))

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if init_database:
            init_db(engine)
            _recover_interrupted_runs(session_factory)
        yield
        engine.dispose()

    app = FastAPI(
        title="REPLAY API",
        version=__version__,
        description="Containerized Incident Reproduction Engine — reproduce allowlisted failures inside Odoo 17.",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.state.settings = settings
    app.state.engine = engine
    app.state.session_factory = session_factory
    app.state.probe_client_factory = probe_factory
    app.state.executor = ReplayExecutor(
        session_factory, run_client_factory, settings.odoo_url, settings.odoo_db,
        max_concurrent=settings.max_concurrent_runs,
    )
    # Root Cause & Fix Assistant: provider from environment only (None = limited diagnostic mode).
    app.state.analysis_config = analysis_config or ProviderConfig.from_env()
    app.state.analysis_provider = build_provider(app.state.analysis_config, analysis_transport)
    app.include_router(router)

    @app.get("/", include_in_schema=False)
    def root():
        return {"name": "REPLAY API", "version": __version__, "docs": "/docs"}

    return app


app = create_app()
