import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { api, type Scenario } from "../api";
import { RunsTable } from "../components/RunsTable";
import { ScenarioRunForm } from "../components/ScenarioRunForm";
import { Severity } from "../components/StatusBadge";
import { useToast } from "../components/Toast";
import { shortError } from "../lib/format";
import { STARTING_POINTS, customToScenario } from "../lib/scenarios";
import { errorText, scenarioText } from "../lib/text";
import { useTitle } from "../lib/title";
import { usePoll } from "../lib/usePoll";

type Source = "all" | "builtin" | "custom";

export function Scenarios() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<Source>("all");
  const builtin = usePoll(() => api.scenarios(), []);
  const custom = usePoll(() => api.customScenarios(), []);
  const operations = usePoll(() => api.operations(), []);

  const mine = useMemo(() => (operations.data ? (custom.data ?? []).map((c) => customToScenario(c, operations.data!)) : []), [custom.data, operations.data]);
  const all = useMemo<Scenario[]>(() => [...mine, ...(builtin.data ?? [])], [mine, builtin.data]);
  const loading = builtin.loading || custom.loading || operations.loading;
  const asked = params.get("s");
  const selected = all.find((s) => s.key === asked) ?? (asked && loading ? undefined : builtin.data?.[0] ?? all[0]);
  const missing = !!asked && !loading && !all.some((s) => s.key === asked);
  const history = usePoll(
    () => (selected ? api.runs({ scenario_key: selected.key, limit: 5 }) : Promise.resolve(null)),
    [selected?.key],
  );

  // Search matches the translated and the technical text, so both languages find the same scenario.
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = (s: Scenario) => {
      if (source !== "all" && (s.source === "custom" ? "custom" : "builtin") !== source) return false;
      if (!q) return true;
      const text = scenarioText(t, s);
      return [text.title, text.summary, s.title, s.key, s.operation ?? "", s.expected_error ?? "", s.category].some((v) => v.toLowerCase().includes(q));
    };
    const out: [string, Scenario[]][] = [];
    const yours = mine.filter(matches);
    if (yours.length) out.push([t("builder.yours"), yours]);
    const byCat = new Map<string, Scenario[]>();
    (builtin.data ?? []).filter(matches).forEach((s) => byCat.set(s.category, [...(byCat.get(s.category) ?? []), s]));
    byCat.forEach((items, cat) => out.push([t(`category.${cat}`, { defaultValue: cat }), items]));
    return out;
  }, [mine, builtin.data, query, source, t]);

  const text = selected ? scenarioText(t, selected) : null;
  useTitle(asked && text ? text.title : t("scenarios.title"));
  const isCustom = selected?.source === "custom";
  const counts: Record<Source, number> = { all: all.length, builtin: builtin.data?.length ?? 0, custom: mine.length };
  const loadError = builtin.error ?? custom.error ?? operations.error;

  return (
    <div className="split split-list">
      <aside className="pane-side pane-list">
        <div className="list-head">
          <div className="sec-head" style={{ padding: 0 }}>
            <h1>{t("scenarios.title")}</h1>
            <Link className="link" to="/builder">{t("scenarios.create")}</Link>
          </div>
          <div className="field">
            <label htmlFor="scenario-search" style={{ fontWeight: 400 }}>{t("scenarios.search")}</label>
            <input id="scenario-search" type="search" className="input" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="seg" role="group" aria-label={t("scenarios.source")} style={{ justifySelf: "start" }}>
            {(["all", "builtin", "custom"] as Source[]).map((s) => (
              <button key={s} aria-pressed={source === s} onClick={() => setSource(s)}>{t(`scenarios.filter.${s}`, { n: counts[s] })}</button>
            ))}
          </div>
        </div>
        <nav className="scroll" aria-label={t("scenarios.title")} data-testid="scenario-list">
          {groups.map(([name, items]) => (
            <div key={name}>
              <h2 className="md-group">{name}</h2>
              {items.map((s) => (
                <Link key={s.key} className="md-item" to={`/scenarios?s=${encodeURIComponent(s.key)}`} aria-current={s.key === selected?.key ? "true" : undefined}
                  onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); setParams({ s: s.key }, { replace: true }); } }}>
                  <span dir="auto">{scenarioText(t, s).title}</span>
                  <span className="tech ltr">{shortError(s.expected_error) ?? "—"}</span>
                </Link>
              ))}
            </div>
          ))}
          {!groups.length && (
            <p className="blank" style={{ paddingInline: 16 }}>
              {loading ? t("common.loading") : source === "custom" && !mine.length ? <>{t("builder.empty")} {t("builder.emptyHint")}</> : t("scenarios.noMatch")}
            </p>
          )}
        </nav>
      </aside>

      <article className="pane" aria-labelledby="scenario-title" key={selected?.key}>
        {loadError != null && <div className="alert" role="alert" style={{ margin: 0 }}>{errorText(t, loadError)}</div>}
        {missing && <div className="notice" style={{ margin: 0 }}>{t("scenarios.missing")}</div>}
        {selected && text ? (
          <>
            <div className="head-row">
              <div>
                <h2 id="scenario-title" dir="auto" style={{ fontSize: 22 }}>{text.title}</h2>
                {text.summary && <p dir="auto">{text.summary}</p>}
                <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", alignItems: "center", marginTop: 8 }}>
                  <span className="muted" style={{ fontSize: 13 }}>{t(`category.${selected.category}`, { defaultValue: selected.category })}</span>
                  <Severity level={selected.severity} />
                  <span className="mono faint ltr">{selected.operation ?? selected.key}</span>
                </div>
              </div>
              {isCustom
                ? <Link className="btn btn-ghost" to={`/builder?id=${selected.key.slice(7)}`}>{t("scenarios.edit")}</Link>
                : STARTING_POINTS[selected.key] && <Link className="btn btn-ghost" to={`/builder?from=${selected.key}`} title={t("scenarios.copyHint")}>{t("scenarios.copy")}</Link>}
            </div>
            <div className="launcher" style={{ margin: 0 }}>
              <ScenarioRunForm scenario={selected} onLaunched={(id) => { toast(t("toast.queued")); navigate(`/runs/${id}`); }} />
            </div>
            <div className="two">
              {text.simulates && <section><h3>{isCustom ? t("builder.purpose") : t("scenarios.simulates")}</h3><p dir="auto">{text.simulates}</p></section>}
              <section>
                <h3>{t("scenarios.expected")}</h3>
                {text.expected && <p>{text.expected}</p>}
                <p className="muted" style={{ marginTop: 4 }}>
                  {selected.expected_error ? <>{t("scenarios.exception")}: <span className="exc">{selected.expected_error}</span></> : t("scenarios.noException")}
                  {selected.expected_message && <>. {t("scenarios.messageContains")}: <span className="mono ltr">“{selected.expected_message}”</span></>}
                </p>
              </section>
            </div>
            <section>
              <div className="sec-head">
                <h3 style={{ margin: 0 }}>{t("scenarios.runs")}</h3>
                {(history.data?.total ?? 0) > 0 && <Link className="link" style={{ fontSize: 13 }} to={`/runs?scenario=${encodeURIComponent(selected.key)}`}>{t("home.allRuns", { n: history.data!.total })}</Link>}
              </div>
              {history.data?.items.length ? <RunsTable runs={history.data.items} /> : <p className="blank">{history.loading ? t("common.loading") : t("scenarios.neverRun")}</p>}
            </section>
          </>
        ) : loadError == null && <p className="blank">{loading ? t("common.loading") : t("scenarios.select")}</p>}
      </article>
    </div>
  );
}
