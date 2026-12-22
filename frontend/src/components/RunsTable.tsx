import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import type { RunSummary } from "../api";
import { Dur, formatDate, relativeTime, shortError, shortId } from "../lib/format";
import { scenarioTitle } from "../lib/text";
import { StatusBadge } from "./StatusBadge";

/** Dense run table. Collapses into stacked rows on narrow screens (class "stack"). */
export function RunsTable({ runs, compact = false }: { runs: RunSummary[]; compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const go = (id: string) => navigate(`/runs/${id}`);
  return (
    <table className="table stack">
      <thead>
        <tr>
          <th>{t("table.scenario")}</th>
          <th>{t("table.status")}</th>
          {!compact && <th>{t("table.observed")}</th>}
          <th className="num">{t("table.duration")}</th>
          <th className="num">{t("table.when")}</th>
        </tr>
      </thead>
      <tbody>
        {runs.map((run) => (
          <tr key={run.id} className="click" tabIndex={0} onClick={() => go(run.id)} onKeyDown={(e) => e.key === "Enter" && go(run.id)}>
            <td className="primary">
              <div className="cell-title" dir="auto">{scenarioTitle(t, run.scenario_key, run.scenario_title)}</div>
              <div className="cell-sub mono ltr">#{shortId(run.id)}{run.replay_of ? ` ↺ #${shortId(run.replay_of)}` : ""}</div>
            </td>
            <td><StatusBadge status={run.status} /></td>
            {!compact && (
              <td>{run.error_type ? <span className="exc">{shortError(run.error_type)}</span> : <span className="faint">—</span>}</td>
            )}
            <td className="num" data-label={t("table.duration")}><Dur ms={run.duration_ms} /></td>
            <td className="num muted nowrap" title={formatDate(run.created_at, i18n.language)}>{relativeTime(run.created_at, i18n.language)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
