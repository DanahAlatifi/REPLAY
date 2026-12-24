import type { TFunction } from "i18next";

import { ApiError, type ParamSpec, type Scenario } from "../api";

/** Translated, human-facing text for a scenario. Falls back to the backend's English text for unknown keys. */
export function scenarioText(t: TFunction, s: Pick<Scenario, "key" | "title" | "summary" | "description">) {
  // Custom scenarios carry the user's own words; never look them up in the translation files.
  if (s.key.startsWith("custom:")) return { title: s.title, summary: s.summary, simulates: s.description, expected: "" };
  const base = `scen.${s.key}`;
  return {
    title: t(`${base}.title`, { defaultValue: s.title }),
    summary: t(`${base}.summary`, { defaultValue: s.summary }),
    simulates: t(`${base}.simulates`, { defaultValue: s.description }),
    expected: t(`${base}.expected`, { defaultValue: "" }),
  };
}

export function scenarioTitle(t: TFunction, key: string, fallback?: string | null): string {
  // Custom scenarios carry the user's own name; never look them up in the translation files.
  if (key.startsWith("custom:")) return fallback ?? key;
  return t(`scen.${key}.title`, { defaultValue: fallback ?? key });
}

export function operationText(t: TFunction, key: string, fallback?: { title: string; description: string }) {
  return {
    title: t(`ops.${key}.title`, { defaultValue: fallback?.title ?? key }),
    description: t(`ops.${key}.description`, { defaultValue: fallback?.description ?? "" }),
  };
}

export function opParamText(t: TFunction, op: string, p: ParamSpec) {
  const base = `ops.${op}.params.${p.name}`;
  return { label: t(`${base}.label`, { defaultValue: p.label }), help: t(`${base}.help`, { defaultValue: p.help }) };
}

export function paramText(t: TFunction, scenarioKey: string, p: ParamSpec) {
  const base = `scen.${scenarioKey}.params.${p.name}`;
  return {
    label: t(`${base}.label`, { defaultValue: p.label }),
    help: t(`${base}.help`, { defaultValue: p.help }),
  };
}

/** Input labels for any scenario: custom ones use their operation's translations. */
export function scenarioParamText(t: TFunction, s: Scenario, p: ParamSpec) {
  return s.operation ? opParamText(t, s.operation, p) : paramText(t, s.key, p);
}

/** UI-facing error text: a translated message for known conditions, the raw backend detail otherwise. */
export function errorText(t: TFunction, error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return t("errors.unreachable");
    if (error.status === 404) return t("errors.notFound");
    if (error.status === 409) return t("errors.inProgress");
    if (error.status === 410) return t("errors.scenarioDeleted");
    return error.message || t("errors.generic");
  }
  if (typeof error === "string") return error;
  return t("errors.generic");
}
