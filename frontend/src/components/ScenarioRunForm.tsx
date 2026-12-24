import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { api, type ParamSpec, type Scenario } from "../api";
import { errorText, scenarioParamText } from "../lib/text";
import { useRunBlock } from "./Environment";
import { IconPlay } from "./Icons";

type Value = string | number | boolean;
type Check = { value?: Value; error?: string };

export function validateParam(spec: ParamSpec, raw: string, t?: TFunction): Check {
  const tr = (key: string, opts: Record<string, string | number>, fallback: string) => (t ? String(t(key, opts)) : fallback);
  if (spec.type === "bool") return { value: raw === "true" };
  if (spec.type === "int") {
    if (raw.trim() === "" || !/^-?\d+$/.test(raw.trim())) return { error: tr("validation.wholeNumber", {}, "Enter a whole number") };
    const n = Number(raw);
    if (spec.min !== null && n < spec.min) return { error: tr("validation.min", { min: spec.min }, `Must be at least ${spec.min}`) };
    if (spec.max !== null && n > spec.max) return { error: tr("validation.max", { max: spec.max }, `Must be at most ${spec.max}`) };
    return { value: n };
  }
  if (spec.type === "str" && spec.pattern && !new RegExp(`^(?:${spec.pattern})$`).test(raw)) {
    return { error: tr("validation.pattern", {}, "Invalid format") };
  }
  return { value: raw };
}

/** Input values, checks and launch for one scenario. Mount with key={scenario.key} so inputs reset with it. */
export function useScenarioRun(scenario: Scenario, onLaunched: (runId: string) => void) {
  const { t } = useTranslation();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(scenario.params.map((p) => [p.name, String(p.default)])),
  );
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const blocked = useRunBlock();

  const checks = useMemo(
    () => Object.fromEntries(scenario.params.map((p) => [p.name, validateParam(p, values[p.name] ?? String(p.default), t)])),
    [scenario, values, t],
  );
  const invalid = Object.values(checks).some((c) => c.error);

  async function launch() {
    if (invalid || blocked || submitting) return;
    setSubmitting(true);
    setServerError(null);
    try {
      const params = Object.fromEntries(Object.entries(checks).map(([k, c]) => [k, c.value]));
      const run = await api.createRun(scenario.key, params);
      onLaunched(run.id);
    } catch (e) {
      setServerError(errorText(t, e));
      setSubmitting(false);
    }
  }

  return { values, set: (name: string, value: string) => setValues((v) => ({ ...v, [name]: value })), checks, invalid, submitting, serverError, blocked, launch };
}

type RunState = ReturnType<typeof useScenarioRun>;

export function ParamField({ scenario, p, run, compact = false }: { scenario: Scenario; p: ParamSpec; run: RunState; compact?: boolean }) {
  const { t } = useTranslation();
  const err = run.checks[p.name]?.error;
  const id = `param-${scenario.key}-${p.name}`;
  const text = scenarioParamText(t, scenario, p);
  const value = run.values[p.name] ?? String(p.default);
  const help = `${text.help}${p.min !== null && p.max !== null ? ` · ${t("scenarios.range", { min: p.min, max: p.max })}` : ""}`;
  return (
    <div className="field">
      {p.type === "bool" ? (
        <>
          <span className="fl">{text.label}</span>
          <label className="toggle" htmlFor={id}>
            <input id={id} type="checkbox" aria-label={text.label} checked={value === "true"} onChange={(e) => run.set(p.name, String(e.target.checked))} />
            {value === "true" ? t("builder.yes") : t("builder.no")}
          </label>
        </>
      ) : (
        <>
          <label htmlFor={id}>{text.label}</label>
          {p.type === "choice" ? (
            <select id={id} className="select ltr" title={compact ? help : undefined} value={value} onChange={(e) => run.set(p.name, e.target.value)}>
              {p.choices?.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          ) : (
            <input id={id} className="input ltr" dir="ltr" title={compact ? help : undefined} inputMode={p.type === "int" ? "numeric" : "text"}
              value={value} aria-invalid={!!err} onChange={(e) => run.set(p.name, e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") run.launch(); }} />
          )}
        </>
      )}
      {err ? <span className="field-error">{err}</span> : !compact && <span className="help">{help}</span>}
    </div>
  );
}

/** Typed, bounded parameter form + launch button. Used on Scenarios and in the quick-run drawer. */
export function ScenarioRunForm({ scenario, onLaunched }: { scenario: Scenario; onLaunched: (runId: string) => void }) {
  const { t } = useTranslation();
  const run = useScenarioRun(scenario, onLaunched);
  return (
    <div className="form-area">
      {scenario.params.length > 0 ? (
        <div className="form-grid">
          {scenario.params.map((p) => <ParamField key={p.name} scenario={scenario} p={p} run={run} />)}
        </div>
      ) : (
        <span className="muted">{t("scenarios.noParams")}</span>
      )}
      {run.serverError && <div className="alert" role="alert" style={{ margin: 0 }}>{run.serverError}</div>}
      <div className="form-actions">
        <span className="note">{run.blocked ?? t("scenarios.safety")}</span>
        <button className="btn btn-primary" onClick={run.launch} disabled={run.invalid || run.submitting || !!run.blocked}>
          <IconPlay size={12} /> {run.submitting ? t("common.launching") : t("common.runReplay")}
        </button>
      </div>
    </div>
  );
}
