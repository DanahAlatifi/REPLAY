import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { api } from "../api";
import { IconSearch } from "../components/Icons";
import { PageHead } from "../components/Layout";
import { ScenarioRunForm } from "../components/ScenarioRunForm";
import { Severity, StatusBadge } from "../components/StatusBadge";
import { useToast } from "../components/Toast";
import { relativeTime, shortError } from "../lib/format";
import { errorText, scenarioText } from "../lib/text";
import { usePoll } from "../lib/usePoll";

export function Scenarios() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const scenarios = usePoll(() => api.scenarios(), []);
  const stats = usePoll(() => api.stats(), []);

  const all = scenarios.data ?? [];
  const selectedKey = params.get("s") ?? all[0]?.key;
  const selected = all.find((s) => s.key === selectedKey) ?? all[0];
  const last = usePoll(
    () => (selected ? api.runs({ scenario_key: selected.key, limit: 1 }) : Promise.resolve(null)),
    [selected?.key],
  );

  // Search matches the translated and the technical text, so both languages find the same scenario.
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = all.filter((s) => {
      if (!q) return true;
      const text = scenarioText(t, s);
      return [text.title, text.summary, s.title, s.key, s.expected_error ?? "", s.category].some((v) => v.toLowerCase().includes(q));
    });
    const byCat = new Map<string, typeof filtered>();
    filtered.forEach((s) => byCat.set(s.category, [...(byCat.get(s.category) ?? []), s]));
    return [...byCat.entries()];
  }, [all, query, t]);

  const text = selected ? scenarioText(t, selected) : null;
  const lastRun = last.data?.items[0];
  const count = selected ? stats.data?.by_scenario[selected.key] ?? 0 : 0;

  return (
    <>
      <PageHead title={t("scenarios.title")} subtitle={t("scenarios.subtitle")} />
      {scenarios.error != null && <div className="alert" role="alert">{errorText(t, scenarios.error)}</div>}

      <div className="md">
        <nav className="panel md-list" aria-label={t("scenarios.title")}>
          <div className="md-search">
            <label className="sr-only" htmlFor="scenario-search">{t("scenarios.title")}</label>
            <div style={{ position: "relative" }}>
              <span style={{ position: "absolute", insetInlineStart: 9, top: 8, color: "var(--ink-3)" }}><IconSearch size={15} /></span>
              <input id="scenario-search" className="input" style={{ paddingInlineStart: 30 }} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("scenarios.title") + "…"} />
            </div>
          </div>
          <div className="scroll">
            {scenarios.loading && !all.length && <div className="panel-body"><div className="skeleton" style={{ height: 120 }} /></div>}
            {groups.map(([cat, items]) => (
              <div key={cat}>
                <div className="md-group label">{t(`category.${cat}`, { defaultValue: cat })}</div>
                {items.map((s) => (
                  <button key={s.key} className="md-item" aria-current={s.key === selected?.key} onClick={() => setParams({ s: s.key }, { replace: true })}>
                    <span className="t">{scenarioText(t, s).title}</span>
                    <span className="s">
                      <span className="exc" style={{ fontSize: 11, color: "var(--ink-3)" }}>{shortError(s.expected_error) ?? "—"}</span>
                      <Severity level={s.severity} />
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="panel-foot"><span>{t("scenarios.count", { count: all.length })}</span></div>
        </nav>

        {selected && text ? (
          <article className="panel" aria-labelledby="scenario-title" key={selected.key}>
            <div className="detail-head">
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <span className="chip">{t(`category.${selected.category}`, { defaultValue: selected.category })}</span>
                <Severity level={selected.severity} />
                <span className="mono faint ltr">{selected.key}</span>
              </div>
              <h2 id="scenario-title">{text.title}</h2>
              <p>{text.summary}</p>
            </div>
            <div className="facts2">
              <div>
                <span className="label">{t("scenarios.simulates")}</span>
                <p>{text.simulates}</p>
              </div>
              <div>
                <span className="label">{t("scenarios.expected")}</span>
                <p>{text.expected || selected.description}</p>
              </div>
            </div>
            <div className="techbox">
              <span className="label">{t("scenarios.technical")}</span>
              <span>{t("scenarios.exception")}: <span className="exc">{selected.expected_error ?? t("scenarios.noException")}</span></span>
              {selected.expected_message && (
                <span>{t("scenarios.messageContains")}: <span className="mono ltr">“{selected.expected_message}”</span></span>
              )}
            </div>
            <div className="techbox" style={{ background: "transparent" }}>
              <span className="label">{t("scenarios.lastResult")}</span>
              {lastRun ? (
                <>
                  <StatusBadge status={lastRun.status} />
                  <Link className="link" to={`/runs/${lastRun.id}`}>{relativeTime(lastRun.created_at, i18n.language)}</Link>
                  <span className="faint">·</span>
                  <span className="muted">{t("scenarios.runsSoFar", { count })}</span>
                  <Link className="link" to={`/runs?scenario=${selected.key}`}>{t("scenarios.viewRuns")}</Link>
                </>
              ) : (
                <span className="muted">{t("scenarios.neverRun")}</span>
              )}
            </div>
            <ScenarioRunForm
              scenario={selected}
              onLaunched={(id) => { toast(t("toast.queued")); navigate(`/runs/${id}`); }}
            />
          </article>
        ) : (
          <div className="panel empty">{scenarios.loading ? t("common.loading") : t("scenarios.select")}</div>
        )}
      </div>
    </>
  );
}
