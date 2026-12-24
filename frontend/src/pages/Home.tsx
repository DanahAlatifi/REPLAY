import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { api, type Report, type RunSummary, type Scenario } from "../api";
import { Chain } from "../components/Chain";
import { useEnvironmentState, useRunBlock, useServiceRows } from "../components/Environment";
import { IconCheck, IconPlay } from "../components/Icons";
import { ParamField, useScenarioRun } from "../components/ScenarioRunForm";
import { StatusBadge } from "../components/StatusBadge";
import { useToast } from "../components/Toast";
import { firstToken, formatDate, relativeTime, shortError } from "../lib/format";
import { groupRuns, isInvestigation, type Investigation } from "../lib/investigations";
import { customToScenario } from "../lib/scenarios";
import { errorText, scenarioText, scenarioTitle } from "../lib/text";
import { useTitle } from "../lib/title";
import { usePoll } from "../lib/usePoll";

const BASELINE = "baseline_healthcheck";
const SHOWN = 5;

function useLaunched() {
  const { t } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  return (id: string) => { toast(t("toast.queued")); navigate(`/runs/${id}`); };
}

/** Starts a scenario with its default inputs. Used by the baseline check and the shortcuts. */
export function useQuickRun() {
  const { t } = useTranslation();
  const toast = useToast();
  const launched = useLaunched();
  const blocked = useRunBlock();
  const [busy, setBusy] = useState(false);
  async function start(key: string) {
    if (blocked || busy) return;
    setBusy(true);
    try {
      launched((await api.createRun(key, {})).id);
    } catch (e) {
      toast(`${t("toast.failed")}: ${errorText(t, e)}`, "error");
      setBusy(false);
    }
  }
  return { start, busy, blocked };
}

/** Environment, scenario, inputs, run: the whole task in one row. */
function Launcher({ scenario, scenarios, onPick }: { scenario: Scenario; scenarios: Scenario[]; onPick: (key: string) => void }) {
  const { t } = useTranslation();
  const env = useEnvironmentState();
  const run = useScenarioRun(scenario, useLaunched());
  const text = scenarioText(t, scenario);
  const builtin = scenarios.filter((s) => s.source !== "custom");
  const custom = scenarios.filter((s) => s.source === "custom");
  const options = (list: Scenario[]) => list.map((s) => <option key={s.key} value={s.key}>{scenarioText(t, s).title}</option>);
  return (
    <div className="launcher" data-testid="launcher">
      <div className="launcher-row">
        <div className="field" style={{ flex: "0 0 auto" }}>
          <span className="fl">{t("nav.environment")}</span>
          <span className="static"><span className={`dotline dot-${env.status}`} /> <bdi>{t("env.odoo")}</bdi></span>
        </div>
        <div className="field wide">
          <label htmlFor="home-scenario">{t("table.scenario")}</label>
          <select id="home-scenario" className="select" value={scenario.key} onChange={(e) => onPick(e.target.value)}>
            {custom.length > 0 && <optgroup label={t("builder.yours")}>{options(custom)}</optgroup>}
            <optgroup label={t("scenarios.builtin")}>{options(builtin)}</optgroup>
          </select>
        </div>
        {scenario.params.map((p) => <ParamField key={p.name} scenario={scenario} p={p} run={run} compact />)}
        <button className="btn btn-primary go" onClick={run.launch} disabled={run.invalid || run.submitting || !!run.blocked}>
          <IconPlay size={13} /> {run.submitting ? t("common.launching") : t("common.runReplay")}
        </button>
      </div>
      {(run.blocked || run.serverError) && (
        <div className="alert" role="alert">{run.serverError ?? run.blocked} {run.blocked && <Link className="link" to="/environment">{t("home.viewEnvironment")}</Link>}</div>
      )}
      <div className="launcher-foot">
        <span>
          {text.summary && <><bdi>{text.summary}</bdi> </>}
          {scenario.expected_error
            ? <>{t("home.expects")} <span className="exc">{scenario.expected_error}</span></>
            : t("home.expectsNone")}
        </span>
        <span className="links">
          <Link className="link" to={`/scenarios?s=${encodeURIComponent(scenario.key)}`}>{t("home.browse")}</Link>
          <Link className="link" to="/builder">{t("scenarios.create")}</Link>
        </span>
      </div>
    </div>
  );
}

function InvestigationRow({ item, deleted }: { item: Investigation; deleted: boolean }) {
  const { t } = useTranslation();
  const { root, runs, latest } = item;
  // The report answers "is there an analysis?" without a 404 for runs that were never analysed.
  const report = usePoll<Report>(() => api.report(root.id), [root.id, runs.length, latest.status]);
  const cause = report.data?.analysis?.root_cause;
  const known = cause && cause.status !== "unknown";
  const state = item.state === "unverified" && root.status === "unexpected_error" && !known ? "unexplained" : item.state;
  const next = state === "in_progress" || state === "pending" || state === "verified" ? "open" : !cause ? "analyze" : deleted ? "open" : known ? "verify" : "open";
  return (
    <div className="irow" data-testid="investigation" data-state={state}>
      <Chain runs={runs} />
      <div>
        <Link className="t" dir="auto" to={`/runs/${root.id}`}>{scenarioTitle(t, root.scenario_key, root.scenario_title)}</Link>
        <div className="d">
          {known ? <bdi>{cause.statement}</bdi> : (
            <>{t("home.raised")} <span className="exc">{shortError(root.error_type) ?? t("common.noError")}</span>. {cause ? t("home.causeUnknown") : t("home.notAnalyzed")}</>
          )}
          {deleted && <> {t("home.deleted")}</>}
        </div>
      </div>
      <span className={`st st-${state}`}>{t(`home.state.${state}`)}</span>
      <span className="do"><Link className="link" to={`/runs/${root.id}`}>{t(`home.next.${next}`)}</Link></span>
    </div>
  );
}

function FirstUse({ onBaseline, busy, blocked, count }: { onBaseline: () => void; busy: boolean; blocked: string | null; count: number }) {
  const { t } = useTranslation();
  const env = useEnvironmentState();
  const ready = env.status === "up";
  return (
    <div className="split split-home">
      <div className="pane" style={{ gap: 0 }}>
        <h1>{t("home.first.title")}</h1>
        <p className="muted" style={{ marginTop: 6, maxWidth: 640 }}>{t("home.first.intro")}</p>
        <ol className="steps-start" data-testid="first-use">
          <li>
            <span className={`n ${ready ? "done" : "next"}`}>{ready && <IconCheck size={14} />}</span>
            <div><strong>{ready ? t("home.first.envReady") : env.text}</strong><p>{blocked ?? t("home.first.envText")}</p></div>
            <Link className="link" to="/environment">{t("home.viewEnvironment")}</Link>
          </li>
          <li>
            <span className={`n ${ready ? "next" : ""}`}>{ready && <IconPlay size={10} />}</span>
            <div><strong>{t("home.first.baseline")}</strong><p>{t("home.first.baselineText")}</p></div>
            <button className="btn btn-primary" onClick={onBaseline} disabled={busy || !!blocked}><IconPlay size={12} /> {t("env.runBaseline")}</button>
          </li>
          <li>
            <span className="n" />
            <div><strong>{t("home.first.failure")}</strong><p>{t("home.first.failureText", { count })}</p></div>
            <Link className="link" to="/scenarios">{t("home.browse")}</Link>
          </li>
          <li>
            <span className="n" />
            <div><strong>{t("home.first.own")}</strong><p>{t("home.first.ownText")}</p></div>
            <Link className="link" to="/builder">{t("scenarios.create")}</Link>
          </li>
        </ol>
      </div>
      <aside className="pane-side">
        <section><h2>{t("home.open")}</h2><p className="blank">{t("home.openEmpty")}</p></section>
        <section><h2>{t("home.recent")}</h2><p className="blank">{t("home.recentEmpty")}</p></section>
      </aside>
    </div>
  );
}

function RecentRuns({ runs }: { runs: RunSummary[] }) {
  const { t, i18n } = useTranslation();
  return (
    <table className="table stack">
      <thead><tr><th>{t("table.scenario")}</th><th>{t("table.status")}</th><th>{t("table.observed")}</th><th className="num">{t("table.when")}</th></tr></thead>
      <tbody>
        {runs.map((r) => (
          <tr key={r.id}>
            <td className="primary"><Link className="cell-title row-link" dir="auto" to={`/runs/${r.id}`}>{scenarioTitle(t, r.scenario_key, r.scenario_title)}</Link></td>
            <td><StatusBadge status={r.status} /></td>
            <td>{r.error_type ? <span className="exc">{shortError(r.error_type)}</span> : <span className="faint">—</span>}</td>
            <td className="num muted nowrap" title={formatDate(r.created_at, i18n.language)}>{relativeTime(r.created_at, i18n.language)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Home() {
  const { t } = useTranslation();
  useTitle(t("nav.home"));
  const runs = usePoll(() => api.runs({ limit: 200 }), [], { interval: 5000, active: () => true });
  const builtin = usePoll(() => api.scenarios(), []);
  const custom = usePoll(() => api.customScenarios(), []);
  const operations = usePoll(() => api.operations(), []);
  const services = useServiceRows();
  const quick = useQuickRun();
  const [picked, setPicked] = useState<string | null>(null);
  const [showVerified, setShowVerified] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const items = runs.data?.items ?? [];
  const scenarios = useMemo<Scenario[]>(
    () => [...(operations.data ? (custom.data ?? []).map((c) => customToScenario(c, operations.data!)) : []), ...(builtin.data ?? [])],
    [builtin.data, custom.data, operations.data],
  );
  const used = useMemo(() => {
    const keys = [...new Set(items.map((r) => r.scenario_key))];
    return keys.map((k) => scenarios.find((s) => s.key === k)).filter((s): s is Scenario => !!s).slice(0, SHOWN);
  }, [items, scenarios]);

  // Start on the scenario used last. Held once chosen, so a poll never changes the form under the user.
  const settled = !runs.loading && !builtin.loading && !custom.loading && !operations.loading;
  useEffect(() => {
    if (!picked && settled && scenarios.length) setPicked((used[0] ?? scenarios.find((s) => s.key !== BASELINE) ?? scenarios[0]).key);
  }, [picked, settled, scenarios, used]);
  const scenario = scenarios.find((s) => s.key === picked);

  const investigations = useMemo(() => groupRuns(items).filter(isInvestigation), [items]);
  const verified = investigations.filter((i) => i.state === "verified");
  const open = investigations.filter((i) => i.state !== "verified");
  const listed = showVerified ? verified : open;
  const visible = showAll ? listed : listed.slice(0, SHOWN);
  const isDeleted = (r: RunSummary) => r.scenario_key.startsWith("custom:") && !!custom.data && !custom.data.some((c) => c.key === r.scenario_key);

  if (runs.data && runs.data.total === 0) {
    return <FirstUse onBaseline={() => quick.start(BASELINE)} busy={quick.busy} blocked={quick.blocked} count={builtin.data?.length ?? 0} />;
  }

  const loadError = runs.error ?? builtin.error;
  return (
    <div className="split split-home">
      <div className="pane">
        <section aria-labelledby="start-title">
          <h1 id="start-title">{t("home.title")}</h1>
          {loadError != null && <div className="alert" role="alert" style={{ margin: "12px 0 0" }}>{errorText(t, loadError)}</div>}
          {scenario
            ? <Launcher key={scenario.key} scenario={scenario} scenarios={scenarios} onPick={setPicked} />
            : loadError == null && <div className="skeleton" style={{ height: 122, marginTop: 12 }} />}
        </section>

        {/* With no data at all, the message above says it; empty sections would look like lost history. */}
        {(runs.data || loadError == null) && <>
        <section aria-labelledby="open-title">
          <div className="sec-head ruled">
            <h2 id="open-title">{showVerified ? t("home.verified") : t("home.open")}</h2>
            {(verified.length > 0 || showVerified) && (
              <button className="linkbtn" onClick={() => { setShowVerified(!showVerified); setShowAll(false); }}>
                {showVerified ? t("home.showOpen", { n: open.length }) : t("home.showVerified", { n: verified.length })}
              </button>
            )}
          </div>
          {visible.map((i) => <InvestigationRow key={i.root.id} item={i} deleted={isDeleted(i.root)} />)}
          {listed.length === 0 && <p className="blank">{t(runs.data ? "home.openEmpty" : "common.loading")}</p>}
          {listed.length > SHOWN && !showAll && <button className="linkbtn" style={{ marginTop: 10 }} onClick={() => setShowAll(true)}>{t("home.showAll", { n: listed.length })}</button>}
        </section>

        <section aria-labelledby="recent-title">
          <div className="sec-head">
            <h2 id="recent-title">{t("home.recent")}</h2>
            <Link className="link" style={{ fontSize: 13 }} to="/runs">{t("home.allRuns", { n: runs.data?.total ?? 0 })}</Link>
          </div>
          <RecentRuns runs={items.slice(0, SHOWN)} />
        </section>
        </>}
      </div>

      <aside className="pane-side">
        {used.length > 0 && (
          <section aria-labelledby="used-title">
            <h2 id="used-title">{t("home.used")}</h2>
            <ul className="quick">
              {used.map((s) => {
                const title = scenarioText(t, s).title;
                return (
                  <li key={s.key}>
                    <Link className="row-link" dir="auto" to={`/scenarios?s=${encodeURIComponent(s.key)}`}>{title}</Link>
                    <button className="btn btn-ghost btn-icon" disabled={quick.busy || !!quick.blocked} onClick={() => quick.start(s.key)}
                      aria-label={t("home.runNamed", { name: title })} title={quick.blocked ?? t("home.runDefaults")}><IconPlay size={12} /></button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        <section aria-labelledby="env-side">
          <h2 id="env-side">{t("nav.environment")}</h2>
          <div className="svc">
            {services.map((r) => (
              <div key={r.key}><bdi>{t(`env.${r.key}`)} {r.key !== "odoo" && r.svc ? firstToken(r.svc.version) : ""}</bdi><span className={`state-${r.status}`}>{t(`env.${r.status}`)}</span></div>
            ))}
          </div>
          <p className="muted" style={{ margin: "14px 0 0", fontSize: 13 }}>
            {t("home.unsure")} <button className="linkbtn" disabled={quick.busy || !!quick.blocked} onClick={() => quick.start(BASELINE)}>{t("env.runBaseline")}</button>
          </p>
        </section>
      </aside>
    </div>
  );
}
