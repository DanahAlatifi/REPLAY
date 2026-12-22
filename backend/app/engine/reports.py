"""Execution reports (JSON and Markdown)."""

import json
from datetime import datetime

from .. import __version__
from ..models import Run
from .executor import scenario_for_run


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def build_report(run: Run) -> dict:
    scenario = scenario_for_run(run)
    evidence = run.server_evidence or {}
    return {
        "report_version": 1,
        "generated_by": f"REPLAY {__version__}",
        "run": {
            "id": run.id,
            "status": run.status,
            "verdict_reason": run.verdict_reason,
            "replay_of": run.replay_of,
            "created_at": _iso(run.created_at),
            "started_at": _iso(run.started_at),
            "finished_at": _iso(run.finished_at),
            "duration_ms": run.duration_ms,
        },
        "scenario": scenario.to_dict() if scenario else {"key": run.scenario_key},
        "scenario_source": scenario.source if scenario else "builtin",
        "parameters": run.params or {},
        "environment": {
            "target": "Odoo",
            "odoo_version": run.odoo_version,
            "url": run.target_url,
            "database": run.target_db,
            "addon": "replay_lab",
        },
        "expectation": {
            "error_type": run.expected_error,
            "message_contains": scenario.expected_message if scenario else None,
        },
        "observed": {
            "error_type": run.error_type,
            "message": run.error_message,
            "traceback": run.traceback,
            "result": run.result,
        },
        "server_evidence": evidence or None,
        "timeline": [
            {"ts": _iso(log.ts), "level": log.level, "source": log.source, "message": log.message}
            for log in run.logs
        ],
        "reproduce": {
            "api": {
                "method": "POST",
                "path": "/api/runs",
                "body": {"scenario_key": run.scenario_key, "params": run.params or {}},
            },
            "odoo_shell": (
                f"env['replay.lab.engine'].{scenario.odoo_method if scenario else 'run_scenario'}("
                f"{(scenario.target_code if scenario else run.scenario_key)!r}, {json.dumps(_odoo_params(run))}, 'manual')"
            ),
        },
    }


def _odoo_params(run: Run) -> dict:
    scenario = scenario_for_run(run)
    params = dict(run.params or {})
    if scenario and scenario.client_timeout_param:
        params.pop(scenario.client_timeout_param, None)
    return params


def report_to_markdown(report: dict) -> str:
    r, sc, env, exp, obs = (report["run"], report["scenario"], report["environment"],
                            report["expectation"], report["observed"])
    lines = [
        f"# REPLAY execution report — {sc.get('title', sc.get('key'))}",
        "",
        f"**Verdict:** `{r['status']}` — {r.get('verdict_reason') or ''}",
        "",
        "| Field | Value |",
        "|---|---|",
        f"| Run ID | `{r['id']}` |",
        f"| Scenario | `{sc.get('key')}` |",
        f"| Started | {r.get('started_at') or '—'} |",
        f"| Finished | {r.get('finished_at') or '—'} |",
        f"| Duration | {r.get('duration_ms') if r.get('duration_ms') is not None else '—'} ms |",
        f"| Target | Odoo {env.get('odoo_version') or '?'} · `{env.get('database') or '?'}` · {env.get('url') or '?'} |",
    ]
    if r.get("replay_of"):
        lines.append(f"| Replay of | `{r['replay_of']}` |")
    lines += [
        "",
        "## Parameters",
        "",
        "```json",
        json.dumps(report["parameters"], indent=2),
        "```",
        "",
        "## Expected vs observed",
        "",
        f"- **Expected:** {exp.get('error_type') or 'no error'}"
        + (f" (message contains “{exp['message_contains']}”)" if exp.get("message_contains") else ""),
        f"- **Observed:** {obs.get('error_type') or 'no error'}",
    ]
    if obs.get("message"):
        lines += ["", "> " + obs["message"].replace("\n", "\n> ")]
    if obs.get("traceback"):
        lines += ["", "## Traceback (client-side)", "", "```", obs["traceback"].rstrip(), "```"]
    ev = report.get("server_evidence")
    if ev:
        lines += [
            "",
            "## Server evidence (replay.execution)",
            "",
            f"- Status: {ev.get('status')}",
            f"- Exception: {ev.get('exception_type') or '—'}",
            f"- Server duration: {ev.get('duration_ms')} ms",
        ]
        if ev.get("server_traceback"):
            lines += ["", "```", str(ev["server_traceback"]).rstrip(), "```"]
    lines += ["", "## Timeline", "", "| Time | Level | Source | Message |", "|---|---|---|---|"]
    for item in report["timeline"]:
        msg = item["message"].replace("|", "\\|").replace("\n", " ")
        lines.append(f"| {item['ts']} | {item['level']} | {item['source']} | {msg} |")
    an = report.get("analysis")
    if an:
        mode = f"AI-assisted ({an['provider']}, {an['model']})" if an["mode"] == "ai" else "Limited diagnostic mode (rule-based, no AI)"
        rc = an.get("root_cause") or {}
        lines += ["", "## Root cause analysis", "", f"- Mode: {mode}"]
        if an.get("fallback_reason"):
            lines.append(f"- AI provider unavailable: {an['fallback_reason']}")
        lines += [f"- Confidence: {(an.get('confidence') or {}).get('level')}", "",
                  f"**Summary:** {an.get('incident_summary')}", "",
                  f"**Root cause ({rc.get('status')}):** {rc.get('statement')}", ""]
        if rc.get("explanation"):
            lines += [rc["explanation"], ""]
        lines.append("**Supporting evidence**")
        for e in an.get("evidence") or []:
            quote = f" — `{e['quote'][:160]}`" if e.get("quote") else ""
            lines.append(f"- [{e.get('status')}] {e.get('label')}: {e.get('detail')}{quote}")
        lines += ["", "**Suggested fixes (not applied)**"]
        lines += [f"{i}. {f.get('title')}: {f.get('detail')}" for i, f in enumerate(an.get("suggested_fixes") or [], 1)]
        lines += ["", "**Verification steps**"]
        lines += [f"{i}. {step}" for i, step in enumerate(an.get("verification_steps") or [], 1)]
    ver = report.get("verification")
    if ver:
        lines += ["", f"**Fix verification:** {ver.get('state')}" + (f" (replay {ver['run_id'][:8]})" if ver.get("run_id") else "")]
    rep = report["reproduce"]
    lines += [
        "",
        "## Reproduce",
        "",
        "Via the REPLAY API:",
        "",
        "```http",
        "POST /api/runs",
        "Content-Type: application/json",
        "",
        json.dumps(rep["api"]["body"], indent=2),
        "```",
        "",
        "Directly in an Odoo shell (`odoo shell -d replay_lab`):",
        "",
        "```python",
        rep["odoo_shell"],
        "```",
        "",
    ]
    return "\n".join(lines)
