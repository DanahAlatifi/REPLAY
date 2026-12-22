import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { api, type ParamSpec, type Scenario } from "../api";
import { errorText, paramText } from "../lib/text";
import { IconPlay } from "./Icons";

type Check = { value?: string | number; error?: string };

export function validateParam(spec: ParamSpec, raw: string, t?: TFunction): Check {
  const tr = (key: string, opts: Record<string, string | number>, fallback: string) => (t ? String(t(key, opts)) : fallback);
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

/** Typed, bounded parameter form + launch button. Used inline on Scenarios and in the quick-run drawer. */
export function ScenarioRunForm({ scenario, onLaunched }: { scenario: Scenario; onLaunched: (runId: string) => void }) {
  const { t } = useTranslation();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(scenario.params.map((p) => [p.name, String(p.default)])),
  );
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const checks = useMemo(
    () => Object.fromEntries(scenario.params.map((p) => [p.name, validateParam(p, values[p.name] ?? "", t)])),
    [scenario, values, t],
  );
  const invalid = Object.values(checks).some((c) => c.error);

  async function launch() {
    if (invalid) return;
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

  return (
    <div className="form-area">
      <span className="label">{t("common.parameters")}</span>
      {scenario.params.length > 0 ? (
        <div className="form-grid">
          {scenario.params.map((p) => {
            const err = checks[p.name]?.error;
            const id = `param-${scenario.key}-${p.name}`;
            const text = paramText(t, scenario.key, p);
            return (
              <div className="field" key={p.name}>
                <label htmlFor={id}>{text.label}</label>
                {p.type === "choice" ? (
                  <select id={id} className="select ltr" value={values[p.name]} onChange={(e) => setValues({ ...values, [p.name]: e.target.value })}>
                    {p.choices?.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                ) : (
                  <input
                    id={id}
                    className="input ltr"
                    dir="ltr"
                    inputMode={p.type === "int" ? "numeric" : "text"}
                    value={values[p.name]}
                    aria-invalid={!!err}
                    onChange={(e) => setValues({ ...values, [p.name]: e.target.value })}
                  />
                )}
                {err ? (
                  <span className="field-error">{err}</span>
                ) : (
                  <span className="help">
                    {text.help}
                    {p.min !== null && p.max !== null ? ` · ${t("scenarios.range", { min: p.min, max: p.max })}` : ""}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <span className="muted">{t("scenarios.noParams")}</span>
      )}
      {serverError && <div className="alert" role="alert" style={{ margin: 0 }}>{serverError}</div>}
      <div className="form-actions">
        <span className="note">{t("scenarios.safety")}</span>
        <button className="btn btn-primary" onClick={launch} disabled={invalid || submitting}>
          <IconPlay size={12} /> {submitting ? t("common.launching") : t("common.runReplay")}
        </button>
      </div>
    </div>
  );
}
