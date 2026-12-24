import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { api, type Scenario } from "../api";
import { EnvironmentPanel } from "../components/Environment";
import { IconChevron, IconPlay } from "../components/Icons";
import { PageHead } from "../components/Layout";
import { RunsTable } from "../components/RunsTable";
import { ScenarioDrawer } from "../components/ScenarioDrawer";
import { Severity, StatusBadge } from "../components/StatusBadge";
import { useToast } from "../components/Toast";
import { Dur, STATUS_ORDER, formatTime, isToday, relativeTime } from "../lib/format";
import { errorText, scenarioText, scenarioTitle } from "../lib/text";
import { useTitle } from "../lib/title";
import { usePoll } from "../lib/usePoll";

export function Overview() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  useTitle(t("overview.title"));
  const navigate = useNavigate();
  const toast = useToast();
  const [launch, setLaunch] = useState<Scenario | null>(null);
  const live = { interval: 4000, active: () => true };
  const stats = usePoll(() => api.stats(), [], live);
  const runs = usePoll(() => api.runs({ limit: 50 }), [], live);
  const scenarios = usePoll(() => api.scenarios(), []);
  const custom = usePoll(() => api.customScenarios(), []);
  // A deleted custom scenario keeps its runs: use the name stored on them instead of its internal key.
  const customName = (key: string) => {
    if (!key.startsWith("custom:")) return undefined;
    const saved = custom.data?.find((c) => c.key === key)?.name;
    if (saved || !custom.data) return saved;
    const past = runs.data?.items.find((r) => r.scenario_key === key)?.scenario_title;
    return past ? t("overview.deletedNamed", { name: past }) : t("overview.deletedScenario");
  };

  const s = stats.data;
  const total = s?.total_runs ?? 0;
  const failed = s ? s.by_status.unexpected_error + s.by_status.infra_error : 0;
  const today = useMemo(() => (runs.data?.items ?? []).filter((r) => isToday(r.created_at)), [runs.data]);
  const recent = (runs.data?.items ?? []).slice(0, 8);
  const lastRun = runs.data?.items[0];

  const frequent = useMemo(() => {
    const counts = s?.by_scenario ?? {};
    return [...(scenarios.data ?? [])].sort((a, b) => (counts[b.key] ?? 0) - (counts[a.key] ?? 0)).slice(0, 6);
  }, [scenarios.data, s]);
  const maxScenario = Math.max(1, ...Object.values(s?.by_scenario ?? {}));

  const loadError = stats.error ?? runs.error;

  return (
    <div className="page">
      <PageHead
        title={t("overview.title")}
        subtitle={t("overview.subtitle")}
        actions={<Link to="/" className="btn btn-primary"><IconPlay size={12} /> {t("overview.newReplay")}</Link>}
      />
      {loadError != null && <div className="alert" role="alert">{errorText(t, loadError)}</div>}

      <div className="ws">
        {/* D. Replay statistics: one divided strip, not a grid of cards */}
        <section className="panel span-12" aria-label={t("overview.stats")}>
          <div className="stats" data-testid="stats">
            <div className="stat">
              <span className="label">{t("overview.total")}</span>
              <div className="value" data-testid="stat-total">{s ? total : "—"}</div>
              <div className="hint">{lastRun ? t("overview.lastRun", { when: relativeTime(lastRun.created_at, lang) }) : "\u00a0"}</div>
            </div>
            <div className="stat">
              <span className="label"><i className="swatch fill-reproduced" />{t("overview.reproduced")}</span>
              <div className="value" data-testid="stat-reproduced">{s ? s.by_status.reproduced : "—"}</div>
              <div className="hint">{t("status.not_reproduced")}: {s ? s.by_status.not_reproduced : "—"}</div>
            </div>
            <div className="stat">
              <span className="label"><i className="swatch fill-passed" />{t("overview.controlPassed")}</span>
              <div className="value" data-testid="stat-passed">{s ? s.by_status.passed : "—"}</div>
              <div className="hint">{t("scen.baseline_healthcheck.title")}</div>
            </div>
            <div className="stat">
              <span className="label"><i className="swatch fill-infra_error" />{t("overview.failed")}</span>
              <div className="value" data-testid="stat-failed">{s ? failed : "—"}</div>
              <div className="hint">{t("overview.failedHint")}</div>
            </div>
            <div className="stat stat-wide">
              <div className="row">
                <span title={t("overview.reproductionRateHint")}>{t("overview.reproductionRate")}</span>
                <strong>{s?.reproduction_rate != null ? `${Math.round(s.reproduction_rate * 100)}%` : "—"}</strong>
              </div>
              <div className="dist" role="img" aria-label={t("overview.distribution")}>
                {s && total > 0 && STATUS_ORDER.filter((k) => s.by_status[k] > 0).map((k) => (
                  <span key={k} className={`fill-${k}`} style={{ flexGrow: s.by_status[k] }} title={`${t(`status.${k}`)}: ${s.by_status[k]}`} />
                ))}
              </div>
              <div className="row">
                <span>{t("overview.avgDuration")}</span>
                <strong><Dur ms={s?.avg_duration_ms} /></strong>
              </div>
            </div>
          </div>
        </section>

        {/* A. Today's activity: timeline */}
        <section className="panel span-7" aria-labelledby="today-title">
          <div className="panel-head">
            <h2 id="today-title">{t("overview.today")}</h2>
            <span className="meta">{t("common.runsCount", { count: today.length })}</span>
          </div>
          {today.length === 0 ? (
            <div className="empty">
              <strong>{runs.loading ? t("common.loading") : t("overview.todayEmpty")}</strong>
              {lastRun && t("overview.lastRun", { when: relativeTime(lastRun.created_at, lang) })}
            </div>
          ) : (
            <ol className="timeline" data-testid="today">
              {today.slice(0, 9).map((r) => (
                <li key={r.id}>
                  <time dateTime={r.created_at}>{formatTime(r.created_at, lang)}</time>
                  <span className="node"><span className={`fill-${r.status}`} /></span>
                  <span className="what">
                    <Link to={`/runs/${r.id}`}>{scenarioTitle(t, r.scenario_key, r.scenario_title)}</Link>
                    <StatusBadge status={r.status} />
                  </span>
                  <span className="side">
                    <Dur ms={r.duration_ms} />
                    <Link to={`/runs/${r.id}`} className="btn btn-quiet btn-sm" aria-label={t("common.details")}>
                      {t("common.details")} <IconChevron size={12} />
                    </Link>
                  </span>
                </li>
              ))}
            </ol>
          )}
          {today.length > 9 && (
            <div className="panel-foot"><span /><Link className="link" to="/runs">{t("common.viewAll")}</Link></div>
          )}
        </section>

        {/* B. Environment + runs per scenario */}
        <div className="col span-5">
          <EnvironmentPanel />
          <section className="panel" aria-labelledby="byscen-title">
            <div className="panel-head"><h2 id="byscen-title">{t("overview.byScenario")}</h2></div>
            <div className="panel-body">
              {total === 0 ? (
                <span className="muted">{t("overview.noRuns")}</span>
              ) : (
                <div className="bars">
                  {Object.entries(s!.by_scenario).map(([key, n]) => (
                    <div className="bar-row" key={key}>
                      <span className="name">{scenarioTitle(t, key, customName(key))}</span>
                      <span className="bar-track"><span style={{ width: `${(n / maxScenario) * 100}%` }} /></span>
                      <span className="n mono">{n}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* C. Scenario library (most used) */}
        <section className="panel span-5" aria-labelledby="lib-title">
          <div className="panel-head">
            <h2 id="lib-title">{t("overview.frequent")}</h2>
            <span className="meta">{t("overview.frequentHint")}</span>
          </div>
          <div>
            {frequent.map((sc) => {
              const text = scenarioText(t, sc);
              const count = s?.by_scenario[sc.key] ?? 0;
              return (
                <div className="srow" key={sc.key}>
                  <div style={{ minWidth: 0 }}>
                    <div className="t">{text.title}</div>
                    <div className="s">
                      <Severity level={sc.severity} />
                      <span>{count ? t("scenarios.runsSoFar", { count }) : t("scenarios.neverRun")}</span>
                    </div>
                  </div>
                  <span className="exc" style={{ fontSize: 11.5 }}>{sc.expected_error ? sc.expected_error.split(".").pop() : ""}</span>
                  <button className="btn btn-ghost btn-sm" onClick={() => setLaunch(sc)}><IconPlay size={10} /> {t("common.run")}</button>
                </div>
              );
            })}
          </div>
          <div className="panel-foot"><span>{t("scenarios.count", { count: scenarios.data?.length ?? 0 })}</span><Link className="link" to="/scenarios">{t("common.viewAll")}</Link></div>
        </section>

        {/* E. Recent activity */}
        <section className="panel span-7" aria-labelledby="recent-title">
          <div className="panel-head">
            <h2 id="recent-title">{t("overview.recent")}</h2>
            <Link className="link" to="/runs" style={{ fontSize: 12 }}>{t("common.viewAll")}</Link>
          </div>
          {recent.length ? <RunsTable runs={recent} /> : <div className="empty">{runs.loading ? t("common.loading") : t("overview.noRuns")}</div>}
        </section>
      </div>

      {launch && (
        <ScenarioDrawer
          scenario={launch}
          onClose={() => setLaunch(null)}
          onLaunched={(id) => { toast(t("toast.queued")); navigate(`/runs/${id}`); }}
        />
      )}
    </div>
  );
}
