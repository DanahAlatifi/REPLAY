import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import type { RunSummary } from "../api";
import { Dur, formatDate, relativeTime, shortError, shortId } from "../lib/format";
import { scenarioTitle } from "../lib/text";
import { StatusBadge } from "./StatusBadge";

/**
 * Dense run table. The scenario name is a real link (new tab, keyboard, copy address); clicking
 * anywhere else on the row opens the run too. Collapses into stacked rows on narrow screens.
 */
export function RunsTable({ runs, compact = false }: { runs: RunSummary[]; compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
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
          <tr key={run.id} className="click" onClick={(e) => { if (!(e.target as Element).closest("a")) navigate(`/runs/${run.id}`); }}>
            <td className="primary">
              <Link className="cell-title row-link" dir="auto" to={`/runs/${run.id}`}>{scenarioTitle(t, run.scenario_key, run.scenario_title)}</Link>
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
