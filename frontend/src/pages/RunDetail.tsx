import { Fragment, type ReactElement, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { ACTIVE_STATUSES, ApiError, api, type RunDetail as Run, type RunLog } from "../api";
import {
  IconAlert, IconBack, IconBug, IconCheck, IconClock, IconCopy, IconDownload, IconMinus, IconPlug, IconReplay, IconTrash,
} from "../components/Icons";
import { AnalysisPanel } from "../components/AnalysisPanel";
import { PageHead } from "../components/Layout";
import { StatusBadge } from "../components/StatusBadge";
import { useToast } from "../components/Toast";
import { Dur, formatDate, formatTime, shortError, shortId } from "../lib/format";
import { errorText, scenarioTitle } from "../lib/text";
import { usePoll } from "../lib/usePoll";

const VERDICT_ICON: Record<string, ReactElement> = {
  reproduced: <IconBug size={18} />,
  passed: <IconCheck size={18} />,
  not_reproduced: <IconMinus size={18} />,
  unexpected_error: <IconAlert size={18} />,
  infra_error: <IconPlug size={18} />,
  running: <IconClock size={18} />,
  queued: <IconClock size={18} />,
};

type Tab = "log" | "rpc" | "server" | "record";

function Traceback({ text }: { text: string }) {
  const lines = text.replace(/\s+$/, "").split("\n");
  const ref = useRef<HTMLPreElement>(null);
  // Open at the bottom: the exception line is what matters first.
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [text]);
  return (
    <pre className="code" data-testid="traceback" ref={ref} dir="ltr">
      {lines.map((line, i) => (
        <span key={i} className={i === lines.length - 1 || /^\S+(Error|Exception|Violation|Warning)\b/.test(line) ? "hl" : undefined}>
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
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const lastLog = useRef(0);

  useEffect(() => {
    lastLog.current = 0;
    setLogs([]);
    setTab(null);
  }, [id]);
  // Incremental log streaming: refetch new entries whenever the run changes state.
  useEffect(() => {
    let cancelled = false;
    api.logs(id, lastLog.current).then((fresh) => {
      if (cancelled || fresh.length === 0) return;
      lastLog.current = fresh[fresh.length - 1].id;
      setLogs((prev) => [...prev, ...fresh.filter((l) => !prev.some((p) => p.id === l.id))]);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [id, run?.status, run?.finished_at, run?.error_type, run?.odoo_version]);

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
    if (!window.confirm(t("run.deleteConfirm"))) return;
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

  const crumb = <Link to="/runs" className="crumb"><IconBack size={12} /> {t("run.back")}</Link>;

  if (error != null && !run) {
    const missing = error instanceof ApiError && error.status === 404;
    return (
      <>
        <PageHead crumb={crumb} title={t("errors.runUnavailable")} />
        <div className="panel empty">
          <strong>{missing ? t("errors.notFound") : errorText(t, error)}</strong>
          <Link to="/runs" className="link">{t("run.back")}</Link>
        </div>
      </>
    );
  }
  if (!run) return <><PageHead crumb={crumb} title={t("common.loading")} /><div className="skeleton" style={{ height: 240 }} /></>;

  const evidence = run.server_evidence as Record<string, string | number | null> | null;
  const active = isActive(run);
  const serverTb = evidence?.server_traceback ? String(evidence.server_traceback) : null;
  const defaultTab: Tab = run.traceback ? "rpc" : serverTb ? "server" : "log";
  const current = tab ?? defaultTab;
  const title = scenarioTitle(t, run.scenario_key, run.scenario_title);
  const expectedHuman = t(`scen.${run.scenario_key}.expected`, { defaultValue: "" });
  const returned = run.result ? (run.result as Record<string, unknown>).result ?? run.result : null;

  return (
    <>
      <PageHead
        crumb={crumb}
        title={<span style={{ display: "inline-flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>{title} <StatusBadge status={run.status} /></span>}
        subtitle={<><span className="mono ltr">#{shortId(run.id)}</span> · {formatDate(run.started_at ?? run.created_at, lang)}</>}
        actions={
          <>
            <a className="btn btn-ghost" href={api.reportUrl(run.id, "markdown")} download><IconDownload size={14} /> {t("run.downloadReport")}</a>
            <a className="btn btn-ghost" href={api.reportUrl(run.id, "json")} target="_blank" rel="noreferrer">{t("run.downloadJson")}</a>
            <button className="btn btn-quiet btn-icon" onClick={remove} disabled={active} aria-label={t("common.delete")} title={t("common.delete")}><IconTrash size={15} /></button>
            <button className="btn btn-primary" onClick={rerun} disabled={busy || active}><IconReplay size={14} /> {t("run.rerun")}</button>
          </>
        }
      />

      <div className="inv">
        <div className="col inv-summary">
          {/* Human-readable: what happened */}
          <section className="panel" aria-labelledby="summary-title">
            <div className={`verdict v-${run.status}`} aria-live="polite">
              <div className="ico">{VERDICT_ICON[run.status]}</div>
              <div>
                <h2 id="summary-title">{active ? t("run.inProgress") : t(`status.${run.status}`)}</h2>
                <p data-testid="explanation">{explanation(t, run)}</p>
              </div>
            </div>
            <div className="compare">
              <div>
                <span className="label">{t("run.expectedOutcome")}</span>
                <div style={{ marginTop: 6 }} className="exc">{run.expected_error ?? t("common.noError")}</div>
                {expectedHuman && <p>{expectedHuman}</p>}
              </div>
              <div>
                <span className="label">{t("run.actualOutcome")}</span>
                <div style={{ marginTop: 6 }} className="exc" data-testid="observed-error">
                  {run.error_type ?? (active ? "…" : t("common.noError"))}
                </div>
                {!run.error_type && returned != null && (
                  <p><span className="faint">{t("run.returned")}: </span><code className="mono ltr">{JSON.stringify(returned)}</code></p>
                )}
              </div>
            </div>
          </section>
        </div>

        <div className="col inv-rest">
          {run.error_type && (
            <section className="panel" aria-labelledby="err-title">
              <div className="panel-head"><h2 id="err-title">{t("run.errorDetails")}</h2></div>
              <div className="panel-body">
                <div className="kv" style={{ gridTemplateColumns: "auto minmax(0,1fr)" }}>
                  <dt style={{ paddingInlineStart: 0 }}>{t("run.errorType")}</dt>
                  <dd className="exc" style={{ textAlign: "start" }}>{run.error_type}</dd>
                </div>
                {run.error_message && (
                  <>
                    <span className="label" style={{ display: "block", marginTop: 10 }}>{t("run.errorMessage")}</span>
                    <div className="errmsg" dir="ltr">{run.error_message}</div>
                  </>
                )}
              </div>
            </section>
          )}

          <AnalysisPanel key={run.id} run={run} />

          {/* Raw technical evidence, unchanged */}
          <section className="panel" aria-labelledby="ev-title">
            <div className="panel-head">
              <div>
                <h2 id="ev-title">{t("run.evidence")}</h2>
                <span className="meta">{t("run.evidenceHint")}</span>
              </div>
              <div className="tabs" role="tablist">
                <button className="tab" role="tab" aria-selected={current === "rpc"} disabled={!run.traceback} onClick={() => setTab("rpc")}>{t("run.rpcTraceback")}</button>
                <button className="tab" role="tab" aria-selected={current === "server"} disabled={!serverTb} onClick={() => setTab("server")}>{t("run.serverTraceback")}</button>
                <button className="tab" role="tab" aria-selected={current === "record"} disabled={!evidence} onClick={() => setTab("record")}>{t("run.serverRecord")}</button>
                <button className="tab" role="tab" aria-selected={current === "log"} onClick={() => setTab("log")}>
                  {t("run.log")} <span className="faint">({logs.length})</span>
                </button>
              </div>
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
            {(current === "rpc" || current === "server") && !run.traceback && !serverTb && <div className="empty">{t("run.noTraceback")}</div>}
          </section>
        </div>

        <aside className="aside">
          <section className="panel" aria-labelledby="facts-title">
            <div className="panel-head"><h2 id="facts-title">{t("run.facts")}</h2></div>
            <dl className="kv">
              <dt>{t("table.status")}</dt><dd><StatusBadge status={run.status} /></dd>
              <dt>{t("run.runId")}</dt>
              <dd>
                <button className="btn btn-quiet btn-sm mono ltr" onClick={copyId} title={t("common.copy")}>
                  {shortId(run.id)} <IconCopy size={12} /> {copied && <span className="faint">{t("common.copied")}</span>}
                </button>
              </dd>
              <dt>{t("run.scenario")}</dt>
              <dd>
                <Link className="link" to={run.scenario_key.startsWith("custom:") ? `/builder?id=${run.scenario_key.slice(7)}` : `/scenarios?s=${run.scenario_key}`}>{title}</Link>
                {run.scenario_source === "custom" && <> <span className="chip">{t("builder.custom")}</span></>}
              </dd>
              <dt>{t("run.started")}</dt><dd>{formatDate(run.started_at, lang)}</dd>
              <dt>{t("run.finished")}</dt><dd>{formatDate(run.finished_at, lang)}</dd>
              <dt>{t("run.duration")}</dt><dd><Dur ms={run.duration_ms} /></dd>
              <dt>{t("run.target")}</dt><dd>Odoo {run.odoo_version ?? "—"}</dd>
              <dt>{t("run.database")}</dt><dd className="mono ltr">{run.target_db ?? "—"}</dd>
              {run.replay_of && (<><dt>↺</dt><dd><Link className="link mono" to={`/runs/${run.replay_of}`}>{t("run.replayOf", { id: shortId(run.replay_of) })}</Link></dd></>)}
            </dl>
          </section>
          <section className="panel" aria-labelledby="params-title">
            <div className="panel-head"><h2 id="params-title">{t("common.parameters")}</h2></div>
            <div className="panel-body">
              {Object.keys(run.params).length ? (
                <dl className="kv" style={{ margin: "-14px" }}>
                  {Object.entries(run.params).map(([k, v]) => (
                    <Fragment key={k}><dt className="mono ltr">{k}</dt><dd className="mono ltr">{String(v)}</dd></Fragment>
                  ))}
                </dl>
              ) : <span className="muted">{t("common.none")}</span>}
            </div>
          </section>
          {run.verdict_reason && (
            <section className="panel">
              <div className="panel-head"><h2>{t("run.engineVerdict")}</h2></div>
              <div className="panel-body mono ltr" style={{ fontSize: 12, color: "var(--ink-2)" }} dir="ltr">{run.verdict_reason}</div>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
