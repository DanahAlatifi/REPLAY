import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { ACTIVE_STATUSES, ApiError, api, type RunDetail as Run, type RunLog } from "../api";
import { AnalysisPanel } from "../components/AnalysisPanel";
import { Node } from "../components/Chain";
import { useConfirm } from "../components/Confirm";
import { useRunBlock } from "../components/Environment";
import { IconCopy, IconReplay, IconTrash } from "../components/Icons";
import { StatusBadge } from "../components/StatusBadge";
import { useToast } from "../components/Toast";
import { Dur, formatDate, formatTime, relativeTime, shortError, shortId } from "../lib/format";
import { groupRuns } from "../lib/investigations";
import { errorText, scenarioTitle } from "../lib/text";
import { useTitle } from "../lib/title";
import { usePoll } from "../lib/usePoll";

type Tab = "log" | "rpc" | "server" | "record";

function Traceback({ text }: { text: string }) {
  const lines = text.replace(/\s+$/, "").split("\n");
  const ref = useRef<HTMLPreElement>(null);
  // The last code line before the exception is where it was raised.
  const raisedAt = lines.map((l, i) => (/^    \S/.test(l) ? i : -1)).filter((i) => i >= 0 && !/^[\s~^]+$/.test(lines[i])).pop();
  // Open at the bottom: the exception line is what matters first.
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [text]);
  return (
    <pre className="code" data-testid="traceback" ref={ref} dir="ltr">
      {lines.map((line, i) => (
        <span key={i} className={i === raisedAt ? "mark" : i === lines.length - 1 || /^\S+(Error|Exception|Violation|Warning)\b/.test(line) ? "hl" : undefined}>
          {line}{"\n"}
        </span>
      ))}
    </pre>
  );
}

/** Human-readable explanation of the verdict, in the UI language. */
function explanation(t: ReturnType<typeof useTranslation>["t"], run: Run): string {
  const expected = run.expected_error ?? t("common.noError");
  const observed = shortError(run.error_type) ?? t("common.noError");
  if (run.status === "unexpected_error" && !run.expected_error) return t("run.explain.unexpected_error_control", { observed });
  return t(`run.explain.${run.status}`, { expected, observed });
}

function StatusLine({ run, text }: { run: Run; text: string }) {
  return <><StatusBadge status={run.status} /> <span data-testid="explanation">{text}</span></>;
}

export function RunDetail() {
  const { id = "" } = useParams();
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const navigate = useNavigate();
  const toast = useToast();
  const isActive = (r: Run) => ACTIVE_STATUSES.includes(r.status);
  const { data: run, error } = usePoll(() => api.run(id), [id], { interval: 1000, active: isActive });
  const [logs, setLogs] = useState<RunLog[]>([]);
  const [tab, setTab] = useState<Tab | null>(null);
  const confirm = useConfirm();
  const blocked = useRunBlock();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const lastLog = useRef(0);

  useEffect(() => {
    lastLog.current = 0;
    setLogs([]);
    setTab(null);
  }, [id]);
  // Incremental log streaming: fetch new entries on every poll while the run is active, and once at the end.
  useEffect(() => {
    let cancelled = false;
    api.logs(id, lastLog.current).then((fresh) => {
      if (cancelled || fresh.length === 0) return;
      lastLog.current = fresh[fresh.length - 1].id;
      setLogs((prev) => [...prev, ...fresh.filter((l) => !prev.some((p) => p.id === l.id))]);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [id, run]);

  // The other runs of this investigation: same scenario, linked through replay_of.
  const siblings = usePoll(
    () => (run ? api.runs({ scenario_key: run.scenario_key, limit: 200 }) : Promise.resolve(null)),
    [run?.id, run?.status],
  );
  const title = run ? scenarioTitle(t, run.scenario_key, run.scenario_title) : null;
  useTitle(title ? `${title} #${shortId(id)}` : t("history.title"));

  async function rerun() {
    setBusy(true);
    try {
      const next = await api.replay(id);
      toast(t("toast.queued"));
      navigate(`/runs/${next.id}`);
    } catch (e) {
      toast(`${t("toast.failed")}: ${errorText(t, e)}`, "error");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!(await confirm({ text: t("run.deleteConfirm"), action: t("run.delete") }))) return;
    try {
      await api.deleteRun(id);
      toast(t("toast.deleted"));
      navigate("/runs");
    } catch (e) {
      toast(`${t("toast.failed")}: ${errorText(t, e)}`, "error");
    }
  }

  async function copyId() {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  }

  if (error != null && !run) {
    const missing = error instanceof ApiError && error.status === 404;
    return (
      <div className="pane">
        <h1>{t("errors.runUnavailable")}</h1>
        <p>{missing ? t("errors.notFound") : errorText(t, error)}</p>
        <p><Link to="/runs" className="link">{t("run.allRuns")}</Link></p>
      </div>
    );
  }
  if (!run) return <div className="pane"><div className="skeleton" style={{ height: 240 }} aria-label={t("common.loading")} /></div>;

  const evidence = run.server_evidence as Record<string, string | number | null> | null;
  const active = isActive(run);
  const serverTb = evidence?.server_traceback ? String(evidence.server_traceback) : null;
  // The server traceback ends in the code that failed; the RPC one wraps it in Odoo's own frames.
  const current: Tab = tab ?? (serverTb ? "server" : run.traceback ? "rpc" : "log");
  const returned = run.result ? (run.result as Record<string, unknown>).result ?? run.result : null;
  const chain = siblings.data?.items ? groupRuns(siblings.data.items).find((g) => g.runs.some((r) => r.id === run.id)) : undefined;
  const members = chain?.runs ?? [run];
  const inputs = Object.entries(run.params);
  const tabs: [Tab, string, boolean][] = [
    ["server", t("run.serverTraceback"), !!serverTb],
    ["rpc", t("run.rpcTraceback"), !!run.traceback],
    ["log", `${t("run.log")} (${logs.length})`, true],
    ["record", t("run.serverRecord"), !!evidence],
  ];

  return (
    <>
      <header className="run-head">
        <div style={{ minWidth: 0 }}>
          <h1 dir="auto">{title}</h1>
          <p aria-live="polite"><StatusLine run={run} text={explanation(t, run)} /></p>
        </div>
        <div className="actions">
          <button className="btn btn-quiet btn-icon" onClick={remove} disabled={active} aria-label={t("run.delete")} title={t("run.delete")}><IconTrash size={15} /></button>
          {!active && <Link className="btn btn-ghost" to={`/reports/${run.id}`}>{t("run.openReport")}</Link>}
          <button className="btn btn-primary" onClick={rerun} disabled={busy || active || !!blocked} title={blocked ?? undefined}><IconReplay size={14} /> {t("run.rerun")}</button>
        </div>
      </header>

      <div className="split split-run">
        <aside className="pane-side">
          <section>
            <h2 className="side-h">{t("run.investigation")}</h2>
            <ol className="run-list" data-testid="chain">
              {members.map((r) => (
                <li key={r.id}>
                  <Link to={`/runs/${r.id}`} aria-current={r.id === run.id ? "page" : undefined}>
                    <Node status={r.id === run.id ? run.status : r.status} />
                    <span>{t(`status.${r.id === run.id ? run.status : r.status}`)}<small title={formatDate(r.created_at, lang)}><span className="mono ltr">{shortId(r.id)}</span> · {relativeTime(r.created_at, lang)}</small></span>
                  </Link>
                </li>
              ))}
              {chain && !["verified", "not_applicable"].includes(chain.state) && (
                <li className="end"><Node status="end" /><span>{t(members[0].status === "unexpected_error" ? "run.endsExpected" : "run.endsFixed")}</span></li>
              )}
            </ol>
          </section>
          <section>
            <h2 className="side-h">{t("run.facts")}</h2>
            <dl className="facts">
              <div><dt>{t("run.runId")}</dt><dd>
                <button className="linkbtn mono ltr" onClick={copyId} title={t("common.copy")}>{copied ? t("common.copied") : <>{shortId(run.id)} <IconCopy size={11} /></>}</button>
              </dd></div>
              <div><dt>{t("run.started")}</dt><dd>{formatDate(run.started_at ?? run.created_at, lang)}</dd></div>
              <div><dt>{t("run.duration")}</dt><dd><Dur ms={run.duration_ms} /></dd></div>
              <div><dt>{t("run.target")}</dt><dd>Odoo {run.odoo_version?.split("-")[0] ?? "—"}</dd></div>
              <div><dt>{t("run.database")}</dt><dd className="mono ltr">{run.target_db ?? "—"}</dd></div>
            </dl>
          </section>
          <section>
            <h2 className="side-h">{t("common.parameters")}</h2>
            <dl className="facts">
              {inputs.length ? inputs.map(([k, v]) => <div key={k}><dt className="mono ltr">{k}</dt><dd className="mono ltr">{String(v)}</dd></div>) : <div className="faint">{t("common.none")}</div>}
            </dl>
          </section>
          <Link className="link side-h" style={{ fontSize: 13 }} to={`/scenarios?s=${encodeURIComponent(run.scenario_key)}`}>{t("run.openScenario")}</Link>
        </aside>

        <div className="pane">
          <section className="compare2" aria-label={t("run.summary")}>
            <div><div className="k">{t("run.expectedOutcome")}</div><div className="exc">{run.expected_error ?? t("common.noError")}</div></div>
            <div><div className="k">{t("run.actualOutcome")}</div><div className="exc" data-testid="observed-error">{run.error_type ?? (active ? "…" : t("common.noError"))}</div></div>
            {run.error_message && <div className="errmsg" dir="ltr">{run.error_message}</div>}
            {!run.error_type && returned != null && <div className="errmsg" dir="ltr">{JSON.stringify(returned)}</div>}
            {["infra_error", "unexpected_error"].includes(run.status) && run.verdict_reason && run.verdict_reason !== run.error_message && (
              <div className="faint mono ltr" style={{ gridColumn: "1 / -1" }} dir="ltr">{run.verdict_reason}</div>
            )}
          </section>
          <AnalysisPanel key={run.id} run={run} />
        </div>

        <section className="ev" aria-label={t("run.evidence")}>
          <div className="tabs" role="tablist" aria-label={t("run.evidence")}>
            {tabs.map(([key, label, enabled]) => (
              <button key={key} className="tab" role="tab" aria-selected={current === key} disabled={!enabled} onClick={() => setTab(key)}>{label}</button>
            ))}
          </div>
          {current === "rpc" && run.traceback && <Traceback text={run.traceback} />}
          {current === "server" && serverTb && <Traceback text={serverTb} />}
          {current === "record" && evidence && (
            <div className="evidence-grid">
              <div><span className="label">{t("run.serverStatus")}</span><strong className="mono">{String(evidence.status)}</strong></div>
              <div><span className="label">{t("run.raisedInOdoo")}</span><strong className="exc">{evidence.exception_type ? String(evidence.exception_type) : "—"}</strong></div>
              <div><span className="label">{t("run.serverTime")}</span><strong><Dur ms={evidence.duration_ms as number | null} /></strong></div>
              <div><span className="label">{t("run.recorded")}</span><strong className="mono ltr">{evidence.create_date ? String(evidence.create_date) : "—"}</strong></div>
            </div>
          )}
          {current === "log" && (
            <ol className="log" data-testid="logs" dir="ltr">
              {logs.map((log) => (
                <li key={log.id} className={log.level}>
                  <time dateTime={log.ts}>{formatTime(log.ts, "en")}</time>
                  <span className="lvl">{log.level}</span>
                  <span className="src">{log.source}</span>
                  <span className="msg">{log.message}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </>
  );
}
