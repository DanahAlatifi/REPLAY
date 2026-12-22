"""The replay execution engine.

A run moves through: queued -> running -> one of the final statuses.

  passed            control scenario succeeded
  reproduced        the expected failure was observed
  not_reproduced    the call succeeded although a failure was expected
  unexpected_error  a different failure than expected was observed
  infra_error       the target could not be reached / prepared (not a verdict on the incident)
"""

import logging
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable

from sqlalchemy.orm import Session, sessionmaker

from ..models import Run, RunLog, RunStatus
from ..scenarios import CLIENT_TIMEOUT, Scenario, get_scenario


def scenario_for_run(run: Run) -> Scenario | None:
    """The scenario definition frozen on the run (custom or built-in); v1.0 runs fall back to the registry."""
    if run.scenario_snapshot:
        return Scenario.from_snapshot(run.scenario_snapshot)
    return get_scenario(run.scenario_key)
from .odoo_client import OdooClient, OdooRPCError, TargetTimeout, TargetUnavailable

logger = logging.getLogger("replay.engine")

ClientFactory = Callable[[], OdooClient]

EVIDENCE_FIELDS = [
    "scenario_code", "status", "exception_type", "exception_message",
    "server_traceback", "duration_ms", "odoo_version", "database", "create_date",
]


@dataclass
class Observation:
    error_type: str | None = None
    message: str | None = None
    traceback: str | None = None

    @property
    def failed(self) -> bool:
        return self.error_type is not None

    @property
    def short_type(self) -> str | None:
        return self.error_type.rsplit(".", 1)[-1] if self.error_type else None


def evaluate(scenario: Scenario, obs: Observation) -> tuple[str, str]:
    """Return (status, human readable reason) for an observation."""
    expected = scenario.expected_error
    if expected is None:
        if not obs.failed:
            return RunStatus.PASSED, "Control scenario completed without error."
        return RunStatus.UNEXPECTED_ERROR, f"Control scenario failed with {obs.error_type}."

    if not obs.failed:
        return RunStatus.NOT_REPRODUCED, f"Expected {expected} but the call completed successfully."

    expected_short = expected.rsplit(".", 1)[-1]
    if obs.error_type != expected and obs.short_type != expected_short:
        return RunStatus.UNEXPECTED_ERROR, f"Expected {expected} but observed {obs.error_type}."

    if scenario.expected_message and scenario.expected_message.lower() not in (obs.message or "").lower():
        return (
            RunStatus.UNEXPECTED_ERROR,
            f"Observed {obs.error_type} but its message does not contain '{scenario.expected_message}'.",
        )
    return RunStatus.REPRODUCED, f"Observed expected {obs.error_type}."


class ReplayExecutor:
    def __init__(self, session_factory: sessionmaker, client_factory: ClientFactory,
                 target_url: str, target_db: str, max_concurrent: int = 2,
                 evidence_delay: float = 0.3):
        self.session_factory = session_factory
        self.client_factory = client_factory
        self.target_url = target_url
        self.target_db = target_db
        self.evidence_delay = evidence_delay
        self._slots = threading.BoundedSemaphore(max(1, max_concurrent))

    # -- logging ---------------------------------------------------------
    @staticmethod
    def _log(session: Session, run_id: str, message: str, level: str = "INFO", source: str = "engine") -> None:
        session.add(RunLog(run_id=run_id, message=message, level=level, source=source))
        session.commit()
        logger.log(getattr(logging, level, logging.INFO), "[run %s] %s", run_id[:8], message)

    # -- main entry --------------------------------------------------------
    def execute(self, run_id: str) -> None:
        with self._slots:
            with self.session_factory() as session:
                run = session.get(Run, run_id)
                if run is None:
                    logger.error("Run %s vanished before execution", run_id)
                    return
                try:
                    self._execute(session, run)
                except Exception as exc:  # engine bug: never leave a run stuck in "running"
                    logger.exception("Engine failure on run %s", run_id)
                    session.rollback()
                    run = session.get(Run, run_id)
                    if run is not None:
                        self._finish(session, run, RunStatus.INFRA_ERROR, f"Internal engine error: {exc!r}")
                        self._log(session, run.id, f"Internal engine error: {exc!r}", "ERROR")

    def _finish(self, session: Session, run: Run, status: str, reason: str) -> None:
        run.status = status
        run.verdict_reason = reason
        run.finished_at = datetime.now(timezone.utc)
        if run.started_at:
            started = run.started_at if run.started_at.tzinfo else run.started_at.replace(tzinfo=timezone.utc)
            run.duration_ms = int((run.finished_at - started).total_seconds() * 1000)
        session.commit()

    def _execute(self, session: Session, run: Run) -> None:
        scenario = scenario_for_run(run)
        run.status = RunStatus.RUNNING
        run.started_at = datetime.now(timezone.utc)
        run.target_url = self.target_url
        run.target_db = self.target_db
        run.expected_error = scenario.expected_error if scenario else None
        session.commit()

        if scenario is None:  # only possible if the allowlist shrank after queuing
            self._log(session, run.id, f"Scenario '{run.scenario_key}' is not allowlisted.", "ERROR")
            self._finish(session, run, RunStatus.INFRA_ERROR, "Scenario not allowlisted.")
            return

        self._log(session, run.id, f"Replay started: {scenario.title} ({scenario.key})")
        self._log(session, run.id, f"Parameters: {run.params or {}}")

        client = self.client_factory()
        try:
            # 1. Prepare: reach target, authenticate, verify addon.
            try:
                version = client.version()
                run.odoo_version = str(version.get("server_version", "unknown"))
                session.commit()
                self._log(session, run.id, f"Target reachable: Odoo {run.odoo_version} at {self.target_url}", source="target")
                uid = client.authenticate()
                self._log(session, run.id, f"Authenticated on database '{self.target_db}' as uid {uid}", source="target")
                addon = client.addon_state("replay_lab")
                if not addon or addon.get("state") != "installed":
                    state = addon.get("state") if addon else "absent"
                    self._log(session, run.id, f"Addon replay_lab is not installed (state: {state})", "ERROR", "target")
                    self._finish(session, run, RunStatus.INFRA_ERROR, f"Addon replay_lab not installed (state: {state}).")
                    return
                self._log(session, run.id, f"Addon replay_lab installed (version {addon.get('latest_version')})", source="target")
            except (TargetUnavailable, TargetTimeout) as exc:
                self._log(session, run.id, f"Environment preparation failed: {exc}", "ERROR", "target")
                self._finish(session, run, RunStatus.INFRA_ERROR, str(exc))
                return
            except OdooRPCError as exc:
                self._log(session, run.id, f"Environment preparation failed: {exc.name}: {exc.message}", "ERROR", "target")
                self._finish(session, run, RunStatus.INFRA_ERROR, f"{exc.name}: {exc.message}")
                return

            # 2. Execute the scenario.
            timeout = None
            if scenario.client_timeout_param:
                timeout = float(run.params.get(scenario.client_timeout_param, 30))
                self._log(session, run.id, f"Client timeout set to {timeout:g}s")
            call_params = {k: v for k, v in (run.params or {}).items() if k != scenario.client_timeout_param}
            if scenario.source == "custom":
                self._log(session, run.id, f"Custom scenario: operation '{scenario.target_code}', expected {scenario.expected_error or 'success'}")
            self._log(session, run.id, f"Invoking replay.lab.engine.{scenario.odoo_method}('{scenario.target_code}')")
            obs = Observation()
            t0 = time.monotonic()
            try:
                result = client.execute_kw(
                    "replay.lab.engine", scenario.odoo_method, [scenario.target_code, call_params, run.id], timeout=timeout,
                )
                run.result = result if isinstance(result, dict) else {"value": result}
                self._log(session, run.id, f"Call returned successfully in {int((time.monotonic() - t0) * 1000)} ms", source="target")
            except OdooRPCError as exc:
                obs = Observation(exc.name, exc.message, exc.debug)
                self._log(session, run.id, f"Target raised {exc.name}: {exc.message}", "ERROR", "odoo")
            except TargetTimeout:
                obs = Observation(CLIENT_TIMEOUT, f"No response within {timeout:g}s" if timeout else "No response", None)
                self._log(session, run.id, obs.message or "Timeout", "ERROR", "engine")
            except TargetUnavailable as exc:
                self._log(session, run.id, f"Target became unavailable: {exc}", "ERROR", "target")
                self._finish(session, run, RunStatus.INFRA_ERROR, str(exc))
                return

            run.error_type = obs.error_type
            run.error_message = obs.message
            run.traceback = obs.traceback
            session.commit()

            # 3. Collect server-side evidence written by the addon.
            run.server_evidence = self._collect_evidence(session, client, run)
            session.commit()

            # 4. Verdict.
            status, reason = evaluate(scenario, obs)
            level = "INFO" if status in (RunStatus.REPRODUCED, RunStatus.PASSED) else "WARNING"
            self._log(session, run.id, f"Verdict: {status} — {reason}", level)
            self._finish(session, run, status, reason)
        finally:
            client.close()

    def _collect_evidence(self, session: Session, client: OdooClient, run: Run) -> dict | None:
        for attempt in range(3):
            try:
                rows = client.execute_kw(
                    "replay.execution", "search_read", [[["correlation_id", "=", run.id]]],
                    {"fields": EVIDENCE_FIELDS, "limit": 1, "order": "id desc"},
                    timeout=10,
                )
            except (OdooRPCError, TargetUnavailable, TargetTimeout) as exc:
                self._log(session, run.id, f"Could not collect server evidence: {exc}", "WARNING", "target")
                return None
            if rows:
                self._log(session, run.id, "Server evidence collected from replay.execution", source="odoo")
                return rows[0]
            time.sleep(self.evidence_delay * (attempt + 1))
        self._log(session, run.id, "No server evidence recorded yet (the server may still be working)", "WARNING", "odoo")
        return None
