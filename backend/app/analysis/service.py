"""Orchestrates analysis: rule-based baseline, optional AI provider, guardrails, verification."""

import json
import logging
import re
from datetime import datetime, timezone

from sqlalchemy import select

from ..models import Run, RunStatus
from . import rules
from .evidence import Evidence, collect
from .providers import AnalysisProvider, ProviderError

logger = logging.getLogger("replay.analysis")

LEVELS = ("high", "medium", "low")
STATUSES = (rules.CONFIRMED, rules.HYPOTHESIS, rules.UNKNOWN)
LANG_NAME = {"en": "English", "ar": "Arabic (natural, professional Modern Standard Arabic)"}

SYSTEM_PROMPT = """You are the root-cause analysis component of REPLAY, an incident reproduction tool for Odoo 17.
You analyse ONLY the evidence provided. Rules:
- Never invent facts, files, functions, values or causes that are not supported by the evidence.
- Mark a statement "confirmed" only if it is directly visible in the evidence, and give an exact quote copied from the evidence.
- Everything inferred is "hypothesis". If the evidence does not explain the failure, root_cause.status is "unknown".
- Suggest fixes, but never claim a fix was applied or that the issue is resolved. Resolution is decided only by a later verification replay.
- Do not propose running arbitrary code against production systems.
- Keep exception names, file paths, code, log lines and identifiers exactly as written (do not translate them).
Reply with one JSON object and nothing else, matching this schema:
{"incident_summary": str,
 "root_cause": {"statement": str, "status": "confirmed"|"hypothesis"|"unknown", "explanation": str},
 "evidence": [{"label": str, "detail": str, "source": "rpc_traceback"|"server_traceback"|"server_evidence"|"log"|"message"|"scenario"|"params"|"history", "quote": str, "status": "confirmed"|"hypothesis"}],
 "suggested_fixes": [{"title": str, "detail": str}],
 "attention": [{"target": str, "kind": "file"|"component"|"configuration", "reason": str}],
 "verification_steps": [str],
 "confidence": {"level": "high"|"medium"|"low", "rationale": str},
 "limitations": [str]}"""


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip().lower()


def _extract_json(text: str) -> dict:
    text = text.strip()
    fence = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S)
    if fence:
        text = fence.group(1)
    else:
        start, end = text.find("{"), text.rfind("}")
        if start == -1 or end == -1:
            raise ValueError("no JSON object in response")
        text = text[start:end + 1]
    data = json.loads(text)
    if not isinstance(data, dict):
        raise ValueError("response is not a JSON object")
    return data


def _s(value, limit=2000) -> str:
    return str(value or "").strip()[:limit]


def apply_guardrails(raw: dict, ev: Evidence, baseline: dict) -> dict:
    """Validate AI output against the evidence. Unsupported claims are downgraded, never trusted."""
    corpus = _norm(ev.corpus())
    notes = []

    evidence = []
    for item in (raw.get("evidence") or [])[:15]:
        if not isinstance(item, dict):
            continue
        quote = _s(item.get("quote"), 400)
        found = bool(quote) and _norm(quote) in corpus
        status = item.get("status") if item.get("status") in STATUSES else rules.HYPOTHESIS
        if status == rules.CONFIRMED and not found:
            status = rules.HYPOTHESIS
            notes.append("quote_not_found")
        evidence.append({"label": _s(item.get("label"), 120), "detail": _s(item.get("detail"), 600),
                         "source": _s(item.get("source"), 32) or "message", "quote": quote or None,
                         "status": status, "quote_verified": found})
    if not evidence:
        evidence = baseline["evidence"]

    rc = raw.get("root_cause") if isinstance(raw.get("root_cause"), dict) else {}
    rc_status = rc.get("status") if rc.get("status") in STATUSES else rules.UNKNOWN
    if rc_status == rules.CONFIRMED and not any(e["status"] == rules.CONFIRMED for e in evidence):
        rc_status = rules.HYPOTHESIS  # nothing verified supports it
        notes.append("root_cause_downgraded")
    root = {"statement": _s(rc.get("statement"), 600) or baseline["root_cause"]["statement"],
            "status": rc_status, "explanation": _s(rc.get("explanation"), 1500)}

    attention = []
    for item in (raw.get("attention") or [])[:10]:
        if not isinstance(item, dict) or not _s(item.get("target")):
            continue
        target = _s(item.get("target"), 200)
        attention.append({"target": target, "kind": item.get("kind") if item.get("kind") in ("file", "component", "configuration") else "component",
                          "reason": _s(item.get("reason"), 400),
                          "status": rules.CONFIRMED if _norm(target) in corpus else rules.HYPOTHESIS})

    # REPLAY never applies fixes: force the flag regardless of what the model wrote.
    fixes = [{"title": _s(f.get("title"), 160), "detail": _s(f.get("detail"), 1200), "status": "proposed", "applied": False}
             for f in (raw.get("suggested_fixes") or [])[:8] if isinstance(f, dict) and _s(f.get("title"))]

    conf = raw.get("confidence") if isinstance(raw.get("confidence"), dict) else {}
    level = conf.get("level") if conf.get("level") in LEVELS else "low"
    if root["status"] != rules.CONFIRMED and level == "high":
        level = "medium"
        notes.append("confidence_capped")
    if root["status"] == rules.UNKNOWN:
        level = "low"

    steps = [_s(x, 400) for x in (raw.get("verification_steps") or []) if _s(x)][:10] or baseline["verification_steps"]
    limitations = [_s(x, 400) for x in (raw.get("limitations") or []) if _s(x)][:8]

    return {
        "incident_summary": _s(raw.get("incident_summary"), 1200) or baseline["incident_summary"],
        "root_cause": root,
        "evidence": evidence,
        "suggested_fixes": fixes or baseline["suggested_fixes"],
        "attention": attention,
        "verification_steps": steps,
        "confidence": {"level": level, "rationale": _s(conf.get("rationale"), 600)},
        "limitations": limitations,
        "guardrail_notes": sorted(set(notes)),
    }


def analyze(session, run: Run, lang: str, provider: AnalysisProvider | None) -> dict:
    ev = collect(session, run)
    baseline = rules.analyze(ev, lang)
    if provider is None:
        return baseline

    prompt = (
        f"Write all prose in {LANG_NAME.get(lang, 'English')}.\n\n"
        f"Deterministic findings already extracted by REPLAY (trust these):\n"
        f"{json.dumps({k: baseline[k] for k in ('incident_summary', 'root_cause', 'evidence')}, ensure_ascii=False)}\n\n"
        f"Recorded evidence:\n{json.dumps(ev.for_prompt(), ensure_ascii=False, default=str)}"
    )
    try:
        raw = _extract_json(provider.complete(SYSTEM_PROMPT, prompt))
        checked = apply_guardrails(raw, ev, baseline)
    except ProviderError as exc:
        logger.warning("AI analysis failed for run %s: %s", run.id[:8], exc)
        return {**baseline, "fallback_reason": str(exc)}
    except (ValueError, json.JSONDecodeError) as exc:
        logger.warning("AI analysis returned invalid output for run %s: %s", run.id[:8], exc)
        return {**baseline, "fallback_reason": f"{provider.name}: invalid response ({exc})"}

    return {
        **baseline,
        **checked,
        "mode": "ai",
        "provider": provider.name,
        "model": provider.model,
        "fallback_reason": None,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "limitations": checked["limitations"] + [
            "AI-assisted analysis: confirmed items were checked against the recorded evidence; everything else is a hypothesis."
            if lang != "ar" else
            "تحليل بمساعدة الذكاء الاصطناعي: جرى التحقق من العناصر المؤكدة مقابل الأدلة المسجلة، وما عداها فرضيات."
        ],
    }


def verification(session, run: Run) -> dict:
    """Whether a later replay of this run verified a fix. Only a finished verification replay counts."""
    if run.status == RunStatus.PASSED:
        return {"state": "not_applicable", "run_id": None, "at": None}
    if run.status in RunStatus.ACTIVE:
        return {"state": "pending", "run_id": None, "at": None}

    # Walk the replay chain (replays of this run, replays of those, ...), newest finished first.
    frontier, descendants = [run.id], []
    for _depth in range(20):
        children = session.scalars(select(Run).where(Run.replay_of.in_(frontier))).all()
        if not children:
            break
        descendants.extend(children)
        frontier = [c.id for c in children]
    finished = sorted((d for d in descendants if d.status in RunStatus.FINAL), key=lambda r: r.created_at, reverse=True)
    active = [d for d in descendants if d.status in RunStatus.ACTIVE]
    if not finished:
        state = "in_progress" if active else "unverified"
        return {"state": state, "run_id": active[0].id if active else None, "at": None}
    latest = finished[0]
    if run.status == RunStatus.UNEXPECTED_ERROR:
        # The failure was the unexpected error itself, so getting the expected result is what proves the fix.
        if latest.status == (RunStatus.REPRODUCED if run.expected_error else RunStatus.PASSED):
            state = "verified"
        elif latest.status == RunStatus.UNEXPECTED_ERROR and latest.error_type == run.error_type:
            state = "still_failing"
        else:
            state = "inconclusive"
    else:
        state = {
            RunStatus.NOT_REPRODUCED: "verified",
            RunStatus.REPRODUCED: "still_failing",
        }.get(latest.status, "inconclusive")
    return {"state": state, "run_id": latest.id, "at": latest.created_at, "run_status": latest.status}
