import { useParams, useSearchParams, Link } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { api, type Report } from "../api";
import { IconDownload } from "../components/Icons";
import { StatusBadge } from "../components/StatusBadge";
import { Dur, formatDate, formatTime, shortError, shortId } from "../lib/format";
import { errorText, scenarioTitle } from "../lib/text";
import { useTitle } from "../lib/title";
import { usePoll } from "../lib/usePoll";
import { Pager, RunFilters, useRunFilters } from "./Runs";

const PAGE = 12;

/** The recorded report, laid out to be read. Same content as the downloads. */
function ReportView({ report }: { report: Report }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { run, observed, expectation, environment, analysis, verification } = report;
  const inputs = Object.entries(report.parameters ?? {});
  const serverTb = report.server_evidence?.server_traceback ? String(report.server_evidence.server_traceback) : null;
  return (
    <div className="rep" data-testid="report">
      <dl className="facts">
        <div><dt>{t("table.status")}</dt><dd><StatusBadge status={run.status} /></dd></div>
        <div><dt>{t("run.runId")}</dt><dd className="mono ltr">{run.id}</dd></div>
        <div><dt>{t("run.expectedOutcome")}</dt><dd className="exc">{expectation.error_type ?? t("common.noError")}</dd></div>
        <div><dt>{t("run.actualOutcome")}</dt><dd className="exc">{observed.error_type ?? t("common.noError")}</dd></div>
        <div><dt>{t("run.started")}</dt><dd>{formatDate(run.started_at, lang)}</dd></div>
        <div><dt>{t("run.duration")}</dt><dd><Dur ms={run.duration_ms} /></dd></div>
        <div><dt>{t("run.target")}</dt><dd>Odoo {environment.odoo_version ?? "—"}</dd></div>
        <div><dt>{t("run.database")}</dt><dd className="mono ltr">{environment.database ?? "—"}</dd></div>
      </dl>
      {inputs.length > 0 && <section><h3>{t("common.parameters")}</h3><p className="mono ltr">{inputs.map(([k, v]) => `${k} = ${String(v)}`).join(", ")}</p></section>}
      {observed.message && <section><h3>{t("run.errorMessage")}</h3><div className="errmsg" dir="ltr">{observed.message}</div></section>}
      {analysis?.root_cause && (
        <section>
          <h3>{t("analysis.rootCause")} <span className={`claim claim-${analysis.root_cause.status}`}>{t(`analysis.claim.${analysis.root_cause.status}`)}</span></h3>
          <div dir={analysis.lang === "ar" ? "rtl" : "ltr"} lang={analysis.lang}>
            <p>{analysis.root_cause.statement}</p>
            {analysis.root_cause.explanation && <p className="muted">{analysis.root_cause.explanation}</p>}
          </div>
        </section>
      )}
      {(analysis?.suggested_fixes?.length ?? 0) > 0 && (
        <section>
          <h3>{t("analysis.fix")} <span className="claim claim-unknown">{t("analysis.notApplied")}</span></h3>
          <ol className="fixlist" dir={analysis!.lang === "ar" ? "rtl" : "ltr"} lang={analysis!.lang}>
            {analysis!.suggested_fixes.map((f, i) => <li key={i}><strong>{f.title}.</strong> {f.detail}</li>)}
          </ol>
        </section>
      )}
      {!analysis && observed.error_type && <p className="muted">{t("reports.noAnalysis")} <Link className="link" to={`/runs/${run.id}`}>{t("reports.openRun")}</Link></p>}
      {verification && verification.state !== "not_applicable" && <section><h3>{t("verify.title")}</h3><p>{t(`verify.state.${verification.state}`)}</p></section>}
      {(serverTb ?? observed.traceback) && (
        <details><summary>{serverTb ? t("run.serverTraceback") : t("run.rpcTraceback")}</summary><pre className="code" dir="ltr">{(serverTb ?? observed.traceback)!.trimEnd()}</pre></details>
      )}
      <section>
        <h3>{t("run.log")}</h3>
        <ol className="log" dir="ltr">
          {report.timeline.map((l, i) => (
            <li key={i} className={l.level}><time dateTime={l.ts}>{formatTime(l.ts, "en")}</time><span className="lvl">{l.level}</span><span className="src">{l.source}</span><span className="msg">{l.message}</span></li>
          ))}
        </ol>
      </section>
      <section>
        <h3>{t("reports.reproduce")}</h3>
        <p className="muted">{t("reports.reproduceApi")}</p>
        <pre className="code" dir="ltr">{`${report.reproduce.api.method} ${report.reproduce.api.path}\n${JSON.stringify(report.reproduce.api.body, null, 2)}`}</pre>
        <p className="muted" style={{ marginTop: 12 }}>{t("reports.reproduceShell")}</p>
        <pre className="code" dir="ltr">{report.reproduce.odoo_shell}</pre>
      </section>
    </div>
  );
}

export function Reports() {
  const { t, i18n } = useTranslation();
  const { id } = useParams();
  const [search] = useSearchParams();
  const filters = useRunFilters();
  const { status, scenario, page, update } = filters;
  const offset = page * PAGE;
  const runs = usePoll(
    () => api.runs({ status: status || undefined, scenario_key: scenario || undefined, limit: PAGE, offset }),
    [status, scenario, offset],
    { interval: 5000, active: () => true },
  );
  const items = runs.data?.items ?? [];
  const selected = id ?? items[0]?.id;
  const report = usePoll<Report | null>(() => (selected ? api.report(selected) : Promise.resolve(null)), [selected],
    { interval: 1500, active: (r) => r?.run?.status === "queued" || r?.run?.status === "running" });
  // While another report loads, never show the previous one under the new name.
  const current = report.data?.run?.id === selected ? report.data : null;
  const title = current ? scenarioTitle(t, current.scenario.key, current.scenario.title) : t("reports.title");
  useTitle(id && current ? `${t("reports.title")}: ${title}` : t("reports.title"));
  const query = search.toString() ? `?${search}` : "";

  return (
    <div className="split split-list">
      <aside className="pane-side pane-list">
        <div className="list-head">
          <h1>{t("reports.title")}</h1>
          <RunFilters {...filters} compact />
        </div>
        {runs.error != null && <div className="alert" role="alert" style={{ margin: "0 16px 12px" }}>{errorText(t, runs.error)}</div>}
        {items.length > 0 ? (
          <>
            <ul className="rlist scroll" data-testid="report-list">
              {items.map((r) => (
                <li key={r.id}>
                  <Link className="md-item" to={`/reports/${r.id}${query}`} replace aria-current={r.id === selected ? "true" : undefined}>
                    <span dir="auto">{scenarioTitle(t, r.scenario_key, r.scenario_title)}</span>
                    <small>{t(`status.${r.status}`)} · {r.error_type ? <><span className="ltr">{shortError(r.error_type)}</span> · </> : null}{formatDate(r.created_at, i18n.language)}</small>
                  </Link>
                </li>
              ))}
            </ul>
            <Pager offset={offset} pageSize={PAGE} total={runs.data!.total} onPage={(p) => update({ page: p })} />
          </>
        ) : (
          <p className="blank" style={{ paddingInline: 16 }}>
            {runs.loading ? t("common.loading") : status || scenario ? t("history.empty") : <>{t("reports.empty")} <Link className="link" to="/">{t("reports.emptyHint")}</Link></>}
          </p>
        )}
      </aside>

      <article className="pane">
        {selected && (
          <div className="head-row">
            <div>
              <h2 dir="auto" style={{ fontSize: 22 }}>{title}</h2>
              {current && <p>#<span className="mono ltr">{shortId(selected)}</span>. <Link className="link" to={`/runs/${selected}`}>{t("reports.openRun")}</Link></p>}
            </div>
            <div className="actions">
              <a className="btn btn-primary" href={api.reportUrl(selected, "markdown")} download><IconDownload size={14} /> {t("reports.markdown")}</a>
              <a className="btn btn-ghost" href={api.reportUrl(selected, "json")} target="_blank" rel="noreferrer">{t("reports.json")}</a>
            </div>
          </div>
        )}
        {report.error != null && selected ? <div className="alert" role="alert">{errorText(t, report.error)}</div>
          : current ? <ReportView report={current} />
          : selected && <div className="skeleton" style={{ height: 220 }} />}
      </article>
    </div>
  );
}
