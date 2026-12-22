import time
from datetime import datetime, timezone
from collections import Counter

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request, Response
from fastapi.responses import PlainTextResponse
from sqlalchemy import func, select, text

from .. import __version__
from .. import analysis as analysis_service
from .. import custom_scenarios as cs
from ..engine import OdooRPCError, TargetTimeout, TargetUnavailable
from ..engine.executor import scenario_for_run
from ..engine.reports import build_report, report_to_markdown
from ..models import CustomScenario, Run, RunAnalysis, RunLog, RunStatus
from ..operations import OPERATIONS
from ..scenarios import SCENARIOS, ParamError, Scenario, get_scenario
from ..schemas import AnalysisRequest, CustomScenarioIn, RunCreate, RunDetail, RunLogOut, RunPage, RunSummary, TargetStatus

router = APIRouter(prefix="/api")


def _session(request: Request):
    return request.app.state.session_factory()


def _summary(run: Run, cls=RunSummary):
    scenario = scenario_for_run(run)
    data = cls.model_validate(run, from_attributes=True)
    data.scenario_title = scenario.title if scenario else run.scenario_key
    data.scenario_source = run.scenario_source or (scenario.source if scenario else "builtin")
    return data


def resolve_scenario(session, key: str) -> Scenario | None:
    """Built-in scenarios come from the code allowlist; custom ones from the database."""
    if key.startswith(cs.CUSTOM_PREFIX):
        row = session.get(CustomScenario, key[len(cs.CUSTOM_PREFIX):])
        if row is None:
            return None
        try:
            return cs.to_scenario(row)
        except cs.ScenarioValidationError:
            return None
    return get_scenario(key)


def _get_run(session, run_id: str) -> Run:
    run = session.get(Run, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found")
    return run


# ---------------------------------------------------------------- health
@router.get("/health")
def health(request: Request):
    db_ok = True
    try:
        with _session(request) as session:
            session.execute(text("SELECT 1"))
    except Exception:
        db_ok = False
    return {"status": "ok" if db_ok else "degraded", "version": __version__, "database": "ok" if db_ok else "error"}


@router.get("/target", response_model=TargetStatus)
def target_status(request: Request):
    settings = request.app.state.settings
    status = TargetStatus(reachable=False, url=settings.odoo_url, database=settings.odoo_db)
    t0 = time.monotonic()
    try:
        with request.app.state.probe_client_factory() as client:
            version = client.version()
            status.reachable = True
            status.latency_ms = int((time.monotonic() - t0) * 1000)
            status.server_version = str(version.get("server_version"))
            client.authenticate()
            status.authenticated = True
            addon = client.addon_state("replay_lab")
            status.addon_state = addon.get("state") if addon else "absent"
            status.addon_version = addon.get("latest_version") if addon else None
    except (TargetUnavailable, TargetTimeout) as exc:
        status.error = str(exc)
    except OdooRPCError as exc:
        status.error = f"{exc.name}: {exc.message}"
    return status


@router.get("/environment")
def environment(request: Request):
    """Live health of every service REPLAY depends on. A service is only "up" when its check succeeds now."""
    settings = request.app.state.settings
    services = [{"key": "api", "status": "up", "version": __version__, "latency_ms": 0, "detail": None, "error": None}]

    # Database used by the backend (PostgreSQL in Docker; SQLite only in local dev mode).
    db = {"key": "database", "status": "down", "engine": None, "version": None, "latency_ms": None,
          "detail": None, "error": None}
    t0 = time.monotonic()
    try:
        with _session(request) as session:
            engine_name = session.get_bind().dialect.name
            db["engine"] = engine_name
            if engine_name == "postgresql":
                db["version"] = session.execute(text("SHOW server_version")).scalar()
            else:
                db["version"] = session.execute(text("SELECT sqlite_version()")).scalar()
            db["latency_ms"] = int((time.monotonic() - t0) * 1000)
            db["status"] = "up"
            db["detail"] = session.get_bind().url.database
    except Exception as exc:
        db["error"] = f"{type(exc).__name__}: {str(exc).splitlines()[0][:200]}"
    services.append(db)

    odoo = {"key": "odoo", "status": "down", "version": None, "latency_ms": None, "detail": settings.odoo_db,
            "addon_state": None, "url": settings.odoo_url, "error": None}
    t0 = time.monotonic()
    try:
        with request.app.state.probe_client_factory() as client:
            version = client.version()
            odoo["latency_ms"] = int((time.monotonic() - t0) * 1000)
            odoo["version"] = str(version.get("server_version"))
            client.authenticate()
            addon = client.addon_state("replay_lab")
            odoo["addon_state"] = addon.get("state") if addon else "absent"
            odoo["status"] = "up" if odoo["addon_state"] == "installed" else "degraded"
    except (TargetUnavailable, TargetTimeout) as exc:
        odoo["error"] = str(exc)
        if odoo["version"]:
            odoo["status"] = "degraded"  # reachable, but authentication or addon check failed
    except OdooRPCError as exc:
        odoo["error"] = f"{exc.name}: {exc.message}"
        odoo["status"] = "degraded"
    services.append(odoo)

    return {"checked_at": datetime.now(timezone.utc).isoformat(), "services": services}


# ------------------------------------------------------------- scenarios
@router.get("/scenarios")
def list_scenarios():
    return [s.to_dict() for s in SCENARIOS.values()]


@router.get("/scenarios/{key}")
def scenario_detail(key: str):
    scenario = get_scenario(key)
    if scenario is None:
        raise HTTPException(status_code=404, detail="Scenario not found")
    return scenario.to_dict()


# ------------------------------------------------------------------ runs
def _queue_run(request: Request, background: BackgroundTasks, scenario_key: str, params: dict,
               replay_of: str | None = None) -> Run:
    with _session(request) as session:
        scenario = resolve_scenario(session, scenario_key)
    if scenario is None:
        raise HTTPException(status_code=422, detail=f"Scenario '{scenario_key}' is not allowlisted")
    try:
        clean = scenario.validate_params(params)
    except ParamError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    with _session(request) as session:
        run = Run(scenario_key=scenario.key, params=clean, status=RunStatus.QUEUED,
                  expected_error=scenario.expected_error, replay_of=replay_of,
                  scenario_source=scenario.source, scenario_snapshot=scenario.to_snapshot())
        session.add(run)
        session.flush()
        session.add(RunLog(run_id=run.id, message="Run queued", source="api"))
        session.commit()
        session.refresh(run)
    background.add_task(request.app.state.executor.execute, run.id)
    return run


@router.post("/runs", status_code=202, response_model=RunDetail)
def create_run(payload: RunCreate, request: Request, background: BackgroundTasks):
    run = _queue_run(request, background, payload.scenario_key, payload.params)
    return _summary(run, RunDetail)


@router.get("/runs", response_model=RunPage)
def list_runs(
    request: Request,
    status: str | None = Query(None),
    scenario_key: str | None = Query(None),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    if status and status not in RunStatus.ALL:
        raise HTTPException(status_code=422, detail=f"Unknown status '{status}'")
    with _session(request) as session:
        query = select(Run)
        count = select(func.count(Run.id))
        if status:
            query, count = query.where(Run.status == status), count.where(Run.status == status)
        if scenario_key:
            query, count = query.where(Run.scenario_key == scenario_key), count.where(Run.scenario_key == scenario_key)
        total = session.scalar(count) or 0
        runs = session.scalars(query.order_by(Run.created_at.desc()).limit(limit).offset(offset)).all()
        return RunPage(items=[_summary(r) for r in runs], total=total, limit=limit, offset=offset)


@router.get("/runs/{run_id}", response_model=RunDetail)
def get_run(run_id: str, request: Request):
    with _session(request) as session:
        return _summary(_get_run(session, run_id), RunDetail)


@router.get("/runs/{run_id}/logs", response_model=list[RunLogOut])
def get_run_logs(run_id: str, request: Request, after_id: int = Query(0, ge=0)):
    with _session(request) as session:
        _get_run(session, run_id)
        logs = session.scalars(
            select(RunLog).where(RunLog.run_id == run_id, RunLog.id > after_id).order_by(RunLog.id)
        ).all()
        return [RunLogOut.model_validate(log) for log in logs]


@router.get("/runs/{run_id}/report")
def get_run_report(run_id: str, request: Request, format: str = Query("json", pattern="^(json|markdown)$")):
    with _session(request) as session:
        run = _get_run(session, run_id)
        report = build_report(run)
        latest = session.scalars(select(RunAnalysis).where(RunAnalysis.run_id == run_id)
                                 .order_by(RunAnalysis.id.desc()).limit(1)).first()
        verification = analysis_service.verification(session, run)
        report["verification"] = {**verification, "at": verification["at"].isoformat() if verification.get("at") else None}
        if latest:
            r = latest.result
            report["analysis"] = {"mode": latest.mode, "provider": latest.provider, "model": latest.model,
                                  "lang": latest.lang, "created_at": latest.created_at.isoformat(),
                                  "fallback_reason": r.get("fallback_reason"),
                                  **{k: r.get(k) for k in ("incident_summary", "root_cause", "evidence", "suggested_fixes",
                                                           "attention", "verification_steps", "confidence", "limitations")}}
    if format == "markdown":
        return PlainTextResponse(
            report_to_markdown(report),
            media_type="text/markdown; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="replay-{run_id[:8]}.md"'},
        )
    return report


@router.post("/runs/{run_id}/replay", status_code=202, response_model=RunDetail)
def replay_run(run_id: str, request: Request, background: BackgroundTasks):
    with _session(request) as session:
        original = _get_run(session, run_id)
        key, params = original.scenario_key, dict(original.params or {})
        if key.startswith("custom:") and resolve_scenario(session, key) is None:
            raise HTTPException(status_code=410, detail="This custom scenario was deleted, so its runs cannot be repeated")
    run = _queue_run(request, background, key, params, replay_of=run_id)
    return _summary(run, RunDetail)


@router.delete("/runs/{run_id}", status_code=204)
def delete_run(run_id: str, request: Request):
    with _session(request) as session:
        run = _get_run(session, run_id)
        if run.status in RunStatus.ACTIVE:
            raise HTTPException(status_code=409, detail="Cannot delete a run that is still in progress")
        session.delete(run)
        session.commit()
    return Response(status_code=204)


# ----------------------------------------------------------------- stats
@router.get("/stats")
def stats(request: Request):
    with _session(request) as session:
        rows = session.execute(select(Run.status, Run.scenario_key, Run.duration_ms, Run.created_at)).all()
        custom_count = session.scalar(select(func.count(CustomScenario.id))) or 0
    by_status = Counter(r.status for r in rows)
    by_scenario = Counter(r.scenario_key for r in rows)
    durations = [r.duration_ms for r in rows if r.duration_ms is not None]
    failure_scenarios = [r for r in rows if r.status in (RunStatus.REPRODUCED, RunStatus.NOT_REPRODUCED, RunStatus.UNEXPECTED_ERROR)]
    reproduced = by_status.get(RunStatus.REPRODUCED, 0)
    return {
        "total_runs": len(rows),
        "by_status": {s: by_status.get(s, 0) for s in RunStatus.ALL},
        "by_scenario": dict(by_scenario.most_common()),
        "reproduction_rate": round(reproduced / len(failure_scenarios), 4) if failure_scenarios else None,
        "avg_duration_ms": int(sum(durations) / len(durations)) if durations else None,
        "last_run_at": max((r.created_at for r in rows), default=None),
        "scenario_count": len(SCENARIOS),
        "custom_scenario_count": custom_count,
    }


# ------------------------------------------------------- custom scenarios
@router.get("/operations")
def list_operations():
    """Registered operation types a custom scenario may use. Anything else is rejected."""
    return [op.to_dict() for op in OPERATIONS.values()]


def _custom_out(session, row: CustomScenario) -> dict:
    key = f"{cs.CUSTOM_PREFIX}{row.id}"
    count = session.scalar(select(func.count(Run.id)).where(Run.scenario_key == key)) or 0
    last = session.scalars(select(Run).where(Run.scenario_key == key).order_by(Run.created_at.desc()).limit(1)).first()
    last_run = {"id": last.id, "status": last.status, "created_at": last.created_at} if last else None
    return cs.to_dict(row, count, last_run)


def _get_custom(session, scenario_id: str) -> CustomScenario:
    row = session.get(CustomScenario, scenario_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Custom scenario not found")
    return row


def _validated(payload: CustomScenarioIn) -> dict:
    try:
        return cs.validate_definition(payload.model_dump(exclude_unset=False))
    except cs.ScenarioValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.errors) from exc


@router.get("/custom-scenarios")
def list_custom_scenarios(request: Request):
    with _session(request) as session:
        rows = session.scalars(select(CustomScenario).order_by(CustomScenario.updated_at.desc())).all()
        return [_custom_out(session, r) for r in rows]


@router.post("/custom-scenarios", status_code=201)
def create_custom_scenario(payload: CustomScenarioIn, request: Request):
    clean = _validated(payload)
    with _session(request) as session:
        if (session.scalar(select(func.count(CustomScenario.id))) or 0) >= cs.MAX_CUSTOM_SCENARIOS:
            raise HTTPException(status_code=422, detail=[{"field": "name", "code": "limit_reached",
                                                          "params": {"max": cs.MAX_CUSTOM_SCENARIOS}}])
        row = CustomScenario(**clean)
        session.add(row)
        session.commit()
        session.refresh(row)
        return _custom_out(session, row)


@router.get("/custom-scenarios/{scenario_id}")
def get_custom_scenario(scenario_id: str, request: Request):
    with _session(request) as session:
        return _custom_out(session, _get_custom(session, scenario_id))


@router.put("/custom-scenarios/{scenario_id}")
def update_custom_scenario(scenario_id: str, payload: CustomScenarioIn, request: Request):
    clean = _validated(payload)
    with _session(request) as session:
        row = _get_custom(session, scenario_id)
        for key, value in clean.items():
            setattr(row, key, value)
        session.commit()
        session.refresh(row)
        return _custom_out(session, row)


@router.delete("/custom-scenarios/{scenario_id}", status_code=204)
def delete_custom_scenario(scenario_id: str, request: Request):
    """Deletes the definition only. Past runs keep their frozen snapshot, so history and reports remain."""
    with _session(request) as session:
        row = _get_custom(session, scenario_id)
        active = session.scalar(select(func.count(Run.id)).where(
            Run.scenario_key == f"{cs.CUSTOM_PREFIX}{row.id}", Run.status.in_(RunStatus.ACTIVE)))
        if active:
            raise HTTPException(status_code=409, detail="This scenario has a run in progress")
        session.delete(row)
        session.commit()
    return Response(status_code=204)


# ------------------------------------------------- root cause analysis
def _analysis_out(row: RunAnalysis, verification: dict) -> dict:
    return {"id": row.id, "run_id": row.run_id, "created_at": row.created_at, "lang": row.lang, "mode": row.mode,
            "provider": row.provider, "model": row.model, "run_status": row.run_status,
            **row.result, "resolved": verification["state"] == "verified", "verification": verification}


@router.get("/analysis/provider")
def analysis_provider(request: Request):
    """Which analysis mode is active. Never includes the API key."""
    return analysis_service.describe(request.app.state.analysis_config)


@router.post("/runs/{run_id}/analysis", status_code=201)
def create_analysis(run_id: str, request: Request, payload: AnalysisRequest | None = None):
    lang = (payload or AnalysisRequest()).lang
    with _session(request) as session:
        run = _get_run(session, run_id)
        if run.status in RunStatus.ACTIVE:
            raise HTTPException(status_code=409, detail="The run is still in progress; analyse it when it has finished")
        result = analysis_service.analyze(session, run, lang, request.app.state.analysis_provider)
        row = RunAnalysis(run_id=run.id, lang=lang, mode=result["mode"], provider=result.get("provider"),
                          model=result.get("model"), run_status=run.status, result=result)
        session.add(row)
        session.commit()
        session.refresh(row)
        return _analysis_out(row, analysis_service.verification(session, run))


@router.get("/runs/{run_id}/analysis")
def latest_analysis(run_id: str, request: Request, lang: str | None = Query(None, pattern="^(en|ar)$")):
    """Latest analysis, preferring the requested language. 404 if the run was never analysed."""
    with _session(request) as session:
        run = _get_run(session, run_id)
        query = select(RunAnalysis).where(RunAnalysis.run_id == run_id).order_by(RunAnalysis.id.desc())
        row = None
        if lang:
            row = session.scalars(query.where(RunAnalysis.lang == lang).limit(1)).first()
        row = row or session.scalars(query.limit(1)).first()
        if row is None:
            raise HTTPException(status_code=404, detail="No analysis for this run yet")
        return _analysis_out(row, analysis_service.verification(session, run))


@router.get("/runs/{run_id}/verification")
def run_verification(run_id: str, request: Request):
    with _session(request) as session:
        return analysis_service.verification(session, _get_run(session, run_id))
