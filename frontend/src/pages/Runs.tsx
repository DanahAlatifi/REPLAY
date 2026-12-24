import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { api, type RunStatus } from "../api";
import { PageHead } from "../components/Layout";
import { RunsTable } from "../components/RunsTable";
import { errorText, scenarioText } from "../lib/text";
import { useTitle } from "../lib/title";
import { usePoll } from "../lib/usePoll";

const PAGE = 20;
export const STATUS_FILTERS: (RunStatus | "")[] = ["", "reproduced", "passed", "not_reproduced", "unexpected_error", "infra_error", "running", "queued"];

/** Filters live in the URL (?status=&scenario=&page=) so views can be linked and survive refresh. */
export function useRunFilters() {
  const [params, setParams] = useSearchParams();
  const status = (params.get("status") ?? "") as RunStatus | "";
  const scenario = params.get("scenario") ?? "";
  const page = Math.max(0, Number(params.get("page") ?? 0) || 0);
  const update = (next: { status?: string; scenario?: string; page?: number }) => {
    const merged = { status, scenario, page: 0, ...next };
    const out: Record<string, string> = {};
    if (merged.status) out.status = merged.status;
    if (merged.scenario) out.scenario = merged.scenario;
    if (merged.page) out.page = String(merged.page);
    setParams(out, { replace: true });
  };
  return { status, scenario, page, update };
}

export function RunFilters({ status, scenario, update, compact = false }: ReturnType<typeof useRunFilters> & { compact?: boolean }) {
  const { t } = useTranslation();
  const scenarios = usePoll(() => api.scenarios(), []);
  const custom = usePoll(() => api.customScenarios(), []);
  return (
    <div className="toolbar">
      {compact ? (
        <select className="select" aria-label={t("history.filterStatus")} value={status} onChange={(e) => update({ status: e.target.value })}>
          <option value="">{t("history.allResults")}</option>
          {STATUS_FILTERS.filter(Boolean).map((f) => <option key={f} value={f}>{t(`status.${f}`)}</option>)}
        </select>
      ) : <div className="seg" role="group" aria-label={t("history.filterStatus")}>
        {STATUS_FILTERS.map((f) => (
          <button key={f || "all"} aria-pressed={status === f} onClick={() => update({ status: f })}>
            {f ? t(`status.${f}`) : t("common.all")}
          </button>
        ))}
      </div>}
      <select className="select" aria-label={t("history.filterScenario")} value={scenario} onChange={(e) => update({ scenario: e.target.value })}>
        <option value="">{t("common.allScenarios")}</option>
        <optgroup label={t("nav.scenarios")}>
          {(scenarios.data ?? []).map((s) => <option key={s.key} value={s.key}>{scenarioText(t, s).title}</option>)}
        </optgroup>
        {(custom.data ?? []).length > 0 && (
          <optgroup label={t("builder.yours")}>
            {(custom.data ?? []).map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
          </optgroup>
        )}
      </select>
    </div>
  );
}

export function Pager({ offset, pageSize, total, onPage }: { offset: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const { t } = useTranslation();
  const page = Math.floor(offset / pageSize);
  return (
    <div className="panel-foot">
      <span>{t("common.pagination", { from: offset + 1, to: Math.min(offset + pageSize, total), total })}</span>
      <div className="actions">
        <button className="btn btn-ghost btn-sm" disabled={page === 0} onClick={() => onPage(page - 1)}>{t("common.previous")}</button>
        <button className="btn btn-ghost btn-sm" disabled={offset + pageSize >= total} onClick={() => onPage(page + 1)}>{t("common.next")}</button>
      </div>
    </div>
  );
}

export function Runs() {
  const { t } = useTranslation();
  useTitle(t("history.title"));
  const filters = useRunFilters();
  const { status, scenario, page, update } = filters;
  const offset = page * PAGE;
  const runs = usePoll(
    () => api.runs({ status: status || undefined, scenario_key: scenario || undefined, limit: PAGE, offset }),
    [status, scenario, offset],
    { interval: 3000, active: () => true },
  );
  const data = runs.data;

  return (
    <div className="page">
      <PageHead title={t("history.title")} subtitle={t("history.subtitle")} />
      <RunFilters {...filters} />
      {runs.error != null && <div className="alert" role="alert">{errorText(t, runs.error)}</div>}
      <section className="panel">
        {data && data.items.length > 0 ? (
          <>
            <RunsTable runs={data.items} />
            <Pager offset={offset} pageSize={PAGE} total={data.total} onPage={(p) => update({ page: p })} />
          </>
        ) : (
          <div className="empty">
            <strong>{runs.loading ? t("common.loading") : t("history.empty")}</strong>
            {!runs.loading && <Link className="link" to="/scenarios">{t("history.emptyHint")}</Link>}
          </div>
        )}
      </section>
    </div>
  );
}
