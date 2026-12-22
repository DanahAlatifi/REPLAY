import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { api } from "../api";
import { IconDownload } from "../components/Icons";
import { PageHead } from "../components/Layout";
import { StatusBadge } from "../components/StatusBadge";
import { Dur, formatDate, shortError, shortId } from "../lib/format";
import { errorText, scenarioTitle } from "../lib/text";
import { usePoll } from "../lib/usePoll";
import { Pager, RunFilters, useRunFilters } from "./Runs";

const PAGE = 20;

export function Reports() {
  const { t, i18n } = useTranslation();
  const filters = useRunFilters();
  const { status, scenario, page, update } = filters;
  const offset = page * PAGE;
  const runs = usePoll(
    () => api.runs({ status: status || undefined, scenario_key: scenario || undefined, limit: PAGE, offset }),
    [status, scenario, offset],
    { interval: 5000, active: () => true },
  );
  const data = runs.data;

  return (
    <>
      <PageHead title={t("reports.title")} subtitle={t("reports.subtitle")} />
      <p className="note" style={{ margin: "-4px 0 12px" }}>{t("reports.about")}</p>
      <RunFilters {...filters} />
      {runs.error != null && <div className="alert" role="alert">{errorText(t, runs.error)}</div>}
      <section className="panel">
        {data && data.items.length > 0 ? (
          <>
            <table className="table stack">
              <thead>
                <tr>
                  <th>{t("table.run")}</th>
                  <th>{t("table.status")}</th>
                  <th>{t("table.observed")}</th>
                  <th>{t("table.started")}</th>
                  <th className="num">{t("table.duration")}</th>
                  <th className="num">{t("reports.format")}</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((r) => (
                  <tr key={r.id}>
                    <td className="primary">
                      <Link className="cell-title" dir="auto" style={{ textDecoration: "none" }} to={`/runs/${r.id}`}>{scenarioTitle(t, r.scenario_key, r.scenario_title)}</Link>
                      <div className="cell-sub mono ltr">#{shortId(r.id)}</div>
                    </td>
                    <td><StatusBadge status={r.status} /></td>
                    <td>{r.error_type ? <span className="exc">{shortError(r.error_type)}</span> : <span className="faint">—</span>}</td>
                    <td className="muted nowrap">{formatDate(r.started_at ?? r.created_at, i18n.language)}</td>
                    <td className="num" data-label={t("table.duration")}><Dur ms={r.duration_ms} /></td>
                    <td className="num">
                      <div className="actions" style={{ justifyContent: "flex-end" }}>
                        <a className="btn btn-ghost btn-sm" href={api.reportUrl(r.id, "markdown")} download aria-label={`${t("reports.markdown")} #${shortId(r.id)}`}>
                          <IconDownload size={12} /> {t("reports.markdown")}
                        </a>
                        <a className="btn btn-quiet btn-sm" href={api.reportUrl(r.id, "json")} target="_blank" rel="noreferrer">{t("reports.json")}</a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager offset={offset} pageSize={PAGE} total={data.total} onPage={(p) => update({ page: p })} />
          </>
        ) : (
          <div className="empty"><strong>{runs.loading ? t("common.loading") : t("reports.empty")}</strong></div>
        )}
      </section>
    </>
  );
}
