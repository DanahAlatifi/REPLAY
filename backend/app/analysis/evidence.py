"""Evidence collected for analysis: only what the run actually recorded."""

import re
from dataclasses import dataclass, field

from sqlalchemy import select

from ..engine.executor import scenario_for_run
from ..models import Run, RunLog, RunStatus

FRAME_RE = re.compile(r'File "(?P<file>[^"]+)", line (?P<line>\d+), in (?P<func>[^\n]+)\n(?P<code>[^\n]*)')
# Frames from the project's own addons (Docker mount or a local checkout), as opposed to Odoo core.
PROJECT_MARKERS = ("/extra-addons/", "/replay_lab/")
MAX_TB = 6000  # characters of each traceback sent to an external provider


@dataclass
class Frame:
    file: str
    line: int
    func: str
    code: str

    @property
    def is_project(self) -> bool:
        return any(m in self.file for m in PROJECT_MARKERS)

    @property
    def short_file(self) -> str:
        for marker in ("/extra-addons/", "/addons/"):
            if marker in self.file:
                return self.file.split(marker, 1)[1]
        return self.file.rsplit("/", 1)[-1]

    def location(self) -> str:
        return f"{self.short_file}:{self.line} in {self.func}"


def parse_frames(traceback: str | None) -> list[Frame]:
    if not traceback:
        return []
    return [Frame(m["file"], int(m["line"]), m["func"].strip(), m["code"].strip())
            for m in FRAME_RE.finditer(traceback)]


@dataclass
class Evidence:
    run: Run
    scenario_title: str
    scenario_source: str
    scenario_description: str
    odoo_target: str
    expected: str | None
    expected_message: str | None
    observed: str | None
    observed_message: str | None
    rpc_traceback: str | None
    server: dict
    logs: list[RunLog]
    previous_reproduced: Run | None
    frames: list[Frame] = field(default_factory=list)

    @property
    def observed_short(self) -> str | None:
        return self.observed.rsplit(".", 1)[-1] if self.observed else None

    @property
    def server_type(self) -> str | None:
        return self.server.get("exception_type") or None

    @property
    def server_message(self) -> str:
        return str(self.server.get("exception_message") or "")

    @property
    def server_traceback(self) -> str | None:
        return self.server.get("server_traceback") or None

    @property
    def origin(self) -> Frame | None:
        """Deepest frame in project code; failing that, the deepest frame at all."""
        project = [f for f in self.frames if f.is_project]
        if project:
            return project[-1]
        return self.frames[-1] if self.frames else None

    def corpus(self) -> str:
        """All recorded text; quotes cited by an AI provider must appear in here."""
        parts = [
            self.run.scenario_key, self.scenario_title, self.scenario_description, self.expected or "",
            self.observed or "", self.observed_message or "", self.rpc_traceback or "",
            self.server_type or "", self.server_message, self.server_traceback or "",
            str(self.server.get("status") or ""), str(self.server.get("duration_ms") or ""),
            self.run.verdict_reason or "", repr(self.run.params or {}),
            *[f"{log.level} {log.source} {log.message}" for log in self.logs],
        ]
        return "\n".join(parts)

    def for_prompt(self) -> dict:
        def clip(text):
            return text[-MAX_TB:] if text and len(text) > MAX_TB else text
        run = self.run
        return {
            "run_id": run.id,
            "status": run.status,
            "verdict_reason": run.verdict_reason,
            "scenario": {"key": run.scenario_key, "title": self.scenario_title, "source": self.scenario_source,
                         "description": self.scenario_description, "odoo_target": self.odoo_target},
            "parameters": run.params,
            "expected": {"error_type": self.expected, "message_contains": self.expected_message},
            "observed": {"error_type": self.observed, "message": self.observed_message, "result": run.result},
            "rpc_traceback": clip(self.rpc_traceback),
            "server_evidence": {
                "status": self.server.get("status"), "exception_type": self.server_type,
                "exception_message": self.server_message, "duration_ms": self.server.get("duration_ms"),
                "server_traceback": clip(self.server_traceback),
            } if self.server else None,
            "execution_log": [f"[{log.level}] {log.source}: {log.message}" for log in self.logs][-40:],
            "environment": {"odoo_version": run.odoo_version, "database": run.target_db, "duration_ms": run.duration_ms},
            "previous_reproduction": {"run_id": self.previous_reproduced.id,
                                      "at": self.previous_reproduced.created_at.isoformat()}
            if self.previous_reproduced else None,
        }


def collect(session, run: Run) -> Evidence:
    scenario = scenario_for_run(run)
    logs = list(session.scalars(select(RunLog).where(RunLog.run_id == run.id).order_by(RunLog.id)).all())
    previous = None
    if run.status != RunStatus.REPRODUCED:
        previous = session.scalars(
            select(Run).where(Run.scenario_key == run.scenario_key, Run.status == RunStatus.REPRODUCED,
                              Run.created_at < run.created_at).order_by(Run.created_at.desc()).limit(1)
        ).first()
    server = run.server_evidence or {}
    frames = parse_frames(server.get("server_traceback") or run.traceback)
    return Evidence(
        run=run,
        scenario_title=scenario.title if scenario else run.scenario_key,
        scenario_source=scenario.source if scenario else "builtin",
        scenario_description=(scenario.description if scenario else "") or "",
        odoo_target=f"replay.lab.engine.{scenario.odoo_method}('{scenario.target_code}')" if scenario else "",
        expected=run.expected_error,
        expected_message=scenario.expected_message if scenario else None,
        observed=run.error_type,
        observed_message=run.error_message,
        rpc_traceback=run.traceback,
        server=server,
        logs=logs,
        previous_reproduced=previous,
        frames=frames,
    )
