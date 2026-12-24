import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import {
  ApiError, api, type CustomScenario, type CustomScenarioInput, type FieldError, type Operation, type ParamSpec, type Scenario,
} from "../api";
import { useConfirm } from "../components/Confirm";
import { useRunBlock } from "../components/Environment";
import { IconBack, IconPlay, IconTrash } from "../components/Icons";
import { PageHead } from "../components/Layout";
import { RunsTable } from "../components/RunsTable";
import { validateParam } from "../components/ScenarioRunForm";
import { Severity, StatusBadge } from "../components/StatusBadge";
import { useToast } from "../components/Toast";
import { UnsavedGuard } from "../components/UnsavedGuard";
import { relativeTime } from "../lib/format";
import { STARTING_POINTS } from "../lib/scenarios";
import { errorText, opParamText, operationText, scenarioText } from "../lib/text";
import { useTitle } from "../lib/title";
import { usePoll } from "../lib/usePoll";

const CATEGORIES = ["Data integrity", "Security", "Workflow", "Code defect", "Configuration", "Performance", "Control"];
const SEVERITIES: Scenario["severity"][] = ["low", "medium", "high", "critical"];
const SUCCESS = "success";

type Draft = CustomScenarioInput;

function blankDraft(op?: Operation): Draft {
  return {
    name: "", description: "", purpose: "", category: op?.group ?? "Data integrity", severity: "medium",
    operation: op?.key ?? "", config: op ? Object.fromEntries(op.params.map((p) => [p.name, p.default])) : {},
    expected_outcome: op?.default_outcome ?? "", expected_message: "",
  };
}

function fromScenario(s: CustomScenario): Draft {
  return {
    name: s.name, description: s.description, purpose: s.purpose, category: s.category, severity: s.severity,
    operation: s.operation, config: { ...s.config }, expected_outcome: s.expected_outcome, expected_message: s.expected_message ?? "",
  };
}

/** A new draft that starts from a built-in scenario: same operation, shared inputs, same expected error. */
function fromBuiltin(s: Scenario, ops: Operation[], title: string, summary: string): Draft | null {
  const start = STARTING_POINTS[s.key];
  const op = ops.find((o) => o.key === start?.operation);
  if (!op) return null;
  const shared = Object.fromEntries(s.params.filter((p) => start.params.includes(p.name)).map((p) => [p.name, p.default]));
  return {
    ...blankDraft(op), name: title.slice(0, 80), description: summary, category: s.category, severity: s.severity,
    config: { ...blankDraft(op).config, ...shared },
  };
}

/** Client-side checks mirroring the backend, so most mistakes are shown before saving. The API stays the authority. */
function clientErrors(d: Draft, op: Operation | undefined, t: ReturnType<typeof useTranslation>["t"]): Record<string, string> {
  const e: Record<string, string> = {};
  const name = d.name.trim();
  if (!name) e.name = t("builder.errors.required");
  else if (name.length < 3) e.name = t("builder.errors.too_short", { min: 3 });
  else if (name.length > 80) e.name = t("builder.errors.too_long", { max: 80 });
  if (d.description.length > 1000) e.description = t("builder.errors.too_long", { max: 1000 });
  if (d.purpose.length > 500) e.purpose = t("builder.errors.too_long", { max: 500 });
  if (d.expected_message.length > 200) e.expected_message = t("builder.errors.too_long", { max: 200 });
  if (!op) e.operation = t("builder.errors.unknown_operation");
  op?.params.forEach((p) => {
    if (p.type === "bool" || p.type === "choice") return;
    const check = validateParam(p, String(d.config[p.name] ?? ""), t);
    if (check.error) e[`config.${p.name}`] = check.error;
  });
  return e;
}

function serverErrors(errors: FieldError[], t: ReturnType<typeof useTranslation>["t"]): Record<string, string> {
  return Object.fromEntries(errors.map((x) => [x.field, t(`builder.errors.${x.code}`, { ...x.params, defaultValue: x.code })]));
}

function InputField({ op, p, value, error, onChange }: {
  op: string; p: ParamSpec; value: string | number | boolean | undefined; error?: string; onChange: (v: string | number | boolean) => void;
}) {
  const { t } = useTranslation();
  const text = opParamText(t, op, p);
  const id = `cfg-${p.name}`;
  return (
    <div className="field">
      {p.type === "bool" ? (
        <>
          <span className="label" style={{ textTransform: "none", letterSpacing: 0, fontSize: 12.5, color: "var(--ink)", fontWeight: 500 }}>{text.label}</span>
          <label className="toggle" htmlFor={id}>
            <input id={id} type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
            {value ? t("builder.yes") : t("builder.no")}
          </label>
        </>
      ) : (
        <>
          <label htmlFor={id}>{text.label}</label>
          {p.type === "choice" ? (
            <select id={id} className="select ltr" value={String(value)} onChange={(e) => onChange(e.target.value)}>
              {p.choices?.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          ) : (
            <input id={id} className="input ltr" dir="ltr" inputMode={p.type === "int" ? "numeric" : "text"} value={String(value ?? "")}
              aria-invalid={!!error}
              onChange={(e) => onChange(p.type === "int" && /^-?\d+$/.test(e.target.value) ? Number(e.target.value) : e.target.value)} />
          )}
        </>
      )}
      {error ? <span className="field-error">{error}</span> : (
        <span className="help">{text.help}{p.min !== null && p.max !== null ? ` · ${t("scenarios.range", { min: p.min, max: p.max })}` : ""}</span>
      )}
    </div>
  );
}

export function Builder() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const confirm = useConfirm();
  const blocked = useRunBlock();
  const selectedId = params.get("id");
  const from = params.get("from");
  const operations = usePoll(() => api.operations(), []);
  const list = usePoll(() => api.customScenarios(), []);
  const builtin = usePoll(() => (from ? api.scenario(from).catch(() => null) : Promise.resolve(null)), [from]);
  const ops = operations.data ?? [];
  const scenarios = list.data ?? [];
  const current = scenarios.find((s) => s.id === selectedId) ?? null;
  const missing = !!selectedId && selectedId !== "new" && !list.loading && !current && list.error == null;

  const [draft, setDraft] = useState<Draft>(blankDraft());
  const [baseline, setBaseline] = useState<string>(JSON.stringify(blankDraft()));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const history = usePoll(
    () => (current ? api.runs({ scenario_key: current.key, limit: 8 }) : Promise.resolve(null)),
    [current?.key, current?.run_count],
    { interval: 4000, active: () => !!current },
  );

  // Load the selected scenario (or a blank draft) into the editor.
  useEffect(() => {
    if (!ops.length) return;
    const blank = blankDraft(ops[0]);
    const text = builtin.data ? scenarioText(t, builtin.data) : null;
    const next = current ? fromScenario(current) : (builtin.data && text && fromBuiltin(builtin.data, ops, text.title, text.summary)) || blank;
    setDraft(next);
    // A draft copied from a built-in scenario is unsaved work until it is created.
    setBaseline(JSON.stringify(current ? next : blank));
    setErrors({});
    setShowErrors(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, current?.updated_at, ops.length, builtin.data?.key]);

  const op = ops.find((o) => o.key === draft.operation);
  const dirty = ops.length > 0 && JSON.stringify(draft) !== baseline;
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  useTitle(draft.name.trim() || t("builder.title"));
  const local = useMemo(() => clientErrors(draft, op, t), [draft, op, t]);
  const shown = showErrors ? { ...local, ...errors } : errors;

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((e) => { const { [key as string]: _drop, ...rest } = e; return rest; });
  }

  function changeOperation(key: string) {
    const next = ops.find((o) => o.key === key);
    if (!next) return;
    setDraft((d) => ({
      ...d, operation: key, config: Object.fromEntries(next.params.map((p) => [p.name, p.default])),
      expected_outcome: next.default_outcome, expected_message: "",
    }));
    setErrors({});
  }

  async function save() {
    setShowErrors(true);
    if (Object.keys(local).length) return;
    setSaving(true);
    try {
      const payload = { ...draft, expected_message: draft.expected_outcome === SUCCESS ? "" : draft.expected_message };
      const saved = current ? await api.updateCustomScenario(current.id, payload) : await api.createCustomScenario(payload);
      toast(current ? t("builder.saved") : t("builder.created"));
      await list.refresh();
      dirtyRef.current = false;
      setParams({ id: saved.id }, { replace: true });
      const next = fromScenario(saved);
      setDraft(next);
      setBaseline(JSON.stringify(next));
      setErrors({});
      setShowErrors(false);
    } catch (e) {
      if (e instanceof ApiError && e.fieldErrors.length) setErrors(serverErrors(e.fieldErrors, t));
      else toast(`${t("toast.failed")}: ${errorText(t, e)}`, "error");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!current || !(await confirm({ text: t("builder.deleteConfirm"), action: t("builder.delete") }))) return;
    try {
      await api.deleteCustomScenario(current.id);
      toast(t("builder.deleted"));
      dirtyRef.current = false;
      navigate("/scenarios", { replace: true });
    } catch (e) {
      toast(`${t("toast.failed")}: ${errorText(t, e)}`, "error");
    }
  }

  async function run() {
    if (!current) return;
    try {
      const r = await api.createRun(current.key, {});
      toast(t("toast.queued"));
      navigate(`/runs/${r.id}`);
    } catch (e) {
      toast(`${t("toast.failed")}: ${errorText(t, e)}`, "error");
    }
  }

  const plan = op ? {
    handler: op.handler,
    inputs: Object.fromEntries(op.params.filter((p) => p.name !== "client_timeout").map((p) => [p.name, draft.config[p.name]])),
    ...(op.params.some((p) => p.name === "client_timeout") ? { client_timeout_s: draft.config.client_timeout } : {}),
    expect: draft.expected_outcome,
    ...(draft.expected_outcome !== SUCCESS && draft.expected_message ? { message_contains: draft.expected_message } : {}),
  } : null;
  const groups = [...new Set(ops.map((o) => o.group))];
  const loadError = operations.error ?? list.error;

  return (
    <div className="page">
      <UnsavedGuard dirty={dirtyRef} />
      <PageHead
        crumb={<Link to={current ? `/scenarios?s=${encodeURIComponent(current.key)}` : "/scenarios"} className="crumb"><IconBack size={12} /> {t("scenarios.title")}</Link>}
        title={current ? t("builder.editTitle") : t("builder.title")}
        subtitle={t("builder.subtitle")}
        actions={current && <Link className="btn btn-ghost" to="/builder">{t("builder.newScenario")}</Link>}
      />
      {loadError != null && <div className="alert" role="alert">{errorText(t, loadError)}</div>}
      {missing && <div className="alert" role="alert">{t("builder.missing")}</div>}

      <div className="builder">
        {/* Editor */}
        <section className="panel" aria-labelledby="editor-title" data-testid="editor">
          <div className="panel-head">
            <h2 id="editor-title" dir="auto">{draft.name.trim() || t("builder.untitled")}</h2>
            {dirty && <span className="dirty">{t("builder.unsaved")}</span>}
          </div>
          {showErrors && Object.keys(shown).length > 0 && <div className="notice" role="alert">{t("builder.errorsTitle")}</div>}

          <div className="cfg-section">
            <header><span className="n">01</span><h3>{t("builder.sectionDefinition")}</h3></header>
            <div className="cfg-body">
              <div className="field">
                <label htmlFor="b-name">{t("builder.name")}</label>
                <input id="b-name" className="input" dir="auto" value={draft.name} placeholder={t("builder.namePlaceholder")} maxLength={120}
                  aria-invalid={!!shown.name} onChange={(e) => set("name", e.target.value)} />
                {shown.name && <span className="field-error">{shown.name}</span>}
              </div>
              <div className="cfg-row">
                <div className="field">
                  <label htmlFor="b-cat">{t("builder.category")}</label>
                  <select id="b-cat" className="select" value={draft.category} onChange={(e) => set("category", e.target.value)}>
                    {CATEGORIES.map((c) => <option key={c} value={c}>{t(`category.${c}`, { defaultValue: c })}</option>)}
                  </select>
                </div>
                <div className="field">
                  <span className="label" style={{ textTransform: "none", letterSpacing: 0, fontSize: 12.5, color: "var(--ink)", fontWeight: 500 }}>{t("builder.severity")}</span>
                  <div className="seg" role="radiogroup" aria-label={t("builder.severity")}>
                    {SEVERITIES.map((s) => (
                      <button key={s} type="button" role="radio" aria-checked={draft.severity === s} aria-pressed={draft.severity === s} onClick={() => set("severity", s)}>
                        {t(`severity.${s}`)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="field">
                <label htmlFor="b-desc">{t("builder.description")}</label>
                <textarea id="b-desc" className="input" dir="auto" value={draft.description} aria-invalid={!!shown.description} onChange={(e) => set("description", e.target.value)} />
                {shown.description ? <span className="field-error">{shown.description}</span> : <span className="help">{t("builder.descriptionHelp")}</span>}
              </div>
              <div className="field">
                <label htmlFor="b-purpose">{t("builder.purpose")}</label>
                <textarea id="b-purpose" className="input" dir="auto" value={draft.purpose} aria-invalid={!!shown.purpose} onChange={(e) => set("purpose", e.target.value)} />
                {shown.purpose ? <span className="field-error">{shown.purpose}</span> : <span className="help">{t("builder.purposeHelp")}</span>}
              </div>
            </div>
          </div>

          <div className="cfg-section">
            <header><span className="n">02</span><h3>{t("builder.sectionOperation")}</h3></header>
            <div className="cfg-body">
              <div className="field">
                <label htmlFor="b-op">{t("builder.operation")}</label>
                <select id="b-op" className="select" value={draft.operation} onChange={(e) => changeOperation(e.target.value)} aria-invalid={!!shown.operation}>
                  {groups.map((g) => (
                    <optgroup key={g} label={t(`ops.groups.${g}`, { defaultValue: g })}>
                      {ops.filter((o) => o.group === g).map((o) => <option key={o.key} value={o.key}>{operationText(t, o.key, o).title}</option>)}
                    </optgroup>
                  ))}
                </select>
                {shown.operation ? <span className="field-error">{shown.operation}</span> : <span className="help">{t("builder.operationHelp")}</span>}
              </div>
              {op && (
                <>
                  <p className="op-desc" style={{ margin: 0 }}>{operationText(t, op.key, op).description}</p>
                  <div className="techbox" style={{ margin: "0 -16px", borderTop: "1px solid var(--line)" }}>
                    <span className="label">{t("builder.handler")}</span><code className="mono ltr">{op.handler}</code>
                  </div>
                </>
              )}
            </div>
          </div>

          {op && (
            <div className="cfg-section">
              <header><span className="n">03</span><h3>{t("builder.sectionInputs")}</h3></header>
              <div className="cfg-body">
                <div className="cfg-row">
                  {op.params.map((p) => (
                    <InputField key={`${op.key}-${p.name}`} op={op.key} p={p} value={draft.config[p.name]} error={shown[`config.${p.name}`]}
                      onChange={(v) => set("config", { ...draft.config, [p.name]: v })} />
                  ))}
                </div>
              </div>
            </div>
          )}

          {op && (
            <div className="cfg-section">
              <header><span className="n">04</span><h3>{t("builder.sectionExpected")}</h3></header>
              <div className="cfg-body">
                <span className="op-desc">{t("builder.outcome")}</span>
                <div className="outcomes" role="radiogroup" aria-label={t("builder.sectionExpected")}>
                  {op.outcomes.map((o) => (
                    <label key={o} className="outcome">
                      <input type="radio" name="outcome" value={o} checked={draft.expected_outcome === o} onChange={() => set("expected_outcome", o)} />
                      {o === SUCCESS ? t("builder.outcomeSuccess") : <span className="exc">{o}</span>}
                    </label>
                  ))}
                </div>
                {shown.expected_outcome && <span className="field-error">{shown.expected_outcome}</span>}
                <div className="field">
                  <label htmlFor="b-msg">{t("builder.messageContains")}</label>
                  <input id="b-msg" className="input ltr" dir="ltr" value={draft.expected_message} disabled={draft.expected_outcome === SUCCESS}
                    aria-invalid={!!shown.expected_message} onChange={(e) => set("expected_message", e.target.value)} />
                  {shown.expected_message ? <span className="field-error">{shown.expected_message}</span> : <span className="help">{t("builder.messageHelp")}</span>}
                </div>
              </div>
            </div>
          )}

          <div className="editor-foot">
            <div className="actions">
              {current && <button className="btn btn-quiet" onClick={remove}><IconTrash size={14} /> {t("builder.delete")}</button>}
              {dirty && current && <button className="btn btn-quiet" onClick={() => { setDraft(JSON.parse(baseline)); setErrors({}); }}>{t("builder.revert")}</button>}
            </div>
            <div className="actions">
              {current && (
                <button className="btn btn-ghost" onClick={run} disabled={dirty || !!blocked} title={dirty ? t("builder.saveFirst") : blocked ?? undefined}>
                  <IconPlay size={11} /> {t("builder.run")}
                </button>
              )}
              <button className="btn btn-primary" onClick={save} disabled={saving || missing || (!dirty && !!current)}>
                {saving ? t("builder.saving") : current ? t("builder.save") : t("builder.create")}
              </button>
            </div>
          </div>
        </section>

        {/* Plan + history */}
        <div className="side-stack">
          <section className="panel" aria-labelledby="plan-title">
            <div className="panel-head"><h2 id="plan-title">{t("builder.sectionPlan")}</h2></div>
            <div className="panel-body" style={{ paddingBottom: 10 }}><span className="note">{t("builder.planHelp")}</span></div>
            <pre className="plan" data-testid="plan">{plan ? JSON.stringify(plan, null, 2) : "—"}</pre>
          </section>
          <p className="note" style={{ margin: "0 2px" }}>{t("builder.safety")}</p>
          {current && (
            <section className="panel" aria-labelledby="hist-title">
              <div className="panel-head">
                <h2 id="hist-title">{t("builder.sectionHistory")}</h2>
                <Link className="link" style={{ fontSize: 12 }} to={`/runs?scenario=${encodeURIComponent(current.key)}`}>{t("common.viewAll")}</Link>
              </div>
              <div className="techbox" style={{ background: "transparent" }}>
                <span className="label">{t("builder.runsSoFar")}</span><strong>{current.run_count}</strong>
                {current.last_run && (<><span className="label">{t("builder.lastResult")}</span>
                  <Link to={`/runs/${current.last_run.id}`}><StatusBadge status={current.last_run.status} /></Link>
                  <span className="faint">{relativeTime(current.last_run.created_at, i18n.language)}</span></>)}
                <Severity level={current.severity} />
              </div>
              {history.data && history.data.items.length > 0
                ? <RunsTable runs={history.data.items} compact />
                : <div className="empty">{t("builder.noRuns")}</div>}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
