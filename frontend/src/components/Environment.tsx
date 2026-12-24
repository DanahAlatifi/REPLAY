import { createContext, useContext, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { api, type EnvironmentHealth, type ServiceHealth } from "../api";
import { firstToken, formatTime } from "../lib/format";
import { usePoll } from "../lib/usePoll";

type EnvState = { data: EnvironmentHealth | null; error: unknown; loading: boolean };
const EnvContext = createContext<EnvState>({ data: null, error: null, loading: true });

/** Polls GET /api/environment once for the whole app (top bar, Home, Environment and Overview share it). */
export function EnvironmentProvider({ children }: { children: ReactNode }) {
  const { data, error, loading } = usePoll(() => api.environment(), [], { interval: 15000, active: () => true });
  return <EnvContext.Provider value={{ data, error, loading }}>{children}</EnvContext.Provider>;
}

export const useEnvironment = () => useContext(EnvContext);

const ORDER: ServiceHealth["key"][] = ["odoo", "database", "api"];

/**
 * Status rows for the three services. When the API itself is unreachable every row is shown as
 * unavailable: nothing is ever displayed as ready unless a live check just confirmed it.
 */
export function useServiceRows() {
  const { data, error, loading } = useEnvironment();
  return ORDER.map((key) => {
    const svc = data?.services.find((s) => s.key === key) ?? null;
    let status: "up" | "down" | "degraded" | "checking" = "checking";
    if (error && !data) status = "down";
    else if (error) status = "down";
    else if (svc) status = svc.status;
    // A SQLite backend means PostgreSQL is not part of this run: never call it ready.
    if (key === "database" && svc?.engine && svc.engine !== "postgresql") status = "degraded";
    if (loading && !data && !error) status = "checking";
    return { key, svc, status };
  });
}

/** The whole environment in one word, for the top bar. */
export function useEnvironmentState(): { status: "up" | "down" | "degraded" | "checking"; text: string } {
  const { t } = useTranslation();
  const rows = useServiceRows();
  const { error } = useEnvironment();
  if (error) return { status: "down", text: t("env.barDown") };
  if (rows.some((r) => r.status === "checking")) return { status: "checking", text: t("env.checking") };
  if (rows.every((r) => r.status === "up")) return { status: "up", text: t("env.barReady") };
  return { status: rows.some((r) => r.status === "down") ? "down" : "degraded", text: t("env.barAttention") };
}

/** Why a replay cannot start right now, or null. A check still in progress never blocks. */
export function useRunBlock(): string | null {
  const { t } = useTranslation();
  const { error } = useEnvironment();
  const odoo = useServiceRows().find((r) => r.key === "odoo");
  if (error) return t("env.blockedApi");
  if (odoo && (odoo.status === "down" || odoo.status === "degraded")) return t("env.blockedOdoo");
  return null;
}

export function EnvironmentLink() {
  const env = useEnvironmentState();
  return (
    <NavLink to="/environment" className="env-link" data-testid="env-link" data-status={env.status}>
      <span className={`dotline dot-${env.status}`} /> {env.text}
    </NavLink>
  );
}

/** One line of plain detail per service (version, database, addon state or the error). */
export function useServiceDetail() {
  const { t } = useTranslation();
  return (key: ServiceHealth["key"], svc: ServiceHealth | null): string => {
    if (!svc) return "";
    if (key === "odoo") {
      if (svc.error) return svc.error;
      if (svc.addon_state && svc.addon_state !== "installed") return t("env.addonMissing");
      return `${svc.version ?? ""} · ${svc.detail ?? ""} · ${t("env.addonState", { state: svc.addon_state })}`;
    }
    if (key === "database") {
      if (svc.error) return svc.error;
      if (svc.engine && svc.engine !== "postgresql") return t("env.sqlite");
      return `${firstToken(svc.version)} · ${svc.detail ?? ""}`;
    }
    return `v${svc.version}`;
  };
}

export function EnvironmentPanel() {
  const { t, i18n } = useTranslation();
  const { data, error } = useEnvironment();
  const rows = useServiceRows();
  const allUp = rows.every((r) => r.status === "up");

  const detail = useServiceDetail();

  return (
    <section className="panel" aria-labelledby="env-title">
      <div className="panel-head">
        <h2 id="env-title">{t("env.title")}</h2>
        <span className="meta">{data ? t("env.checkedAt", { time: formatTime(data.checked_at, i18n.language) }) : t("env.checking")}</span>
      </div>
      <div>
        {rows.map((r) => (
          <div className="srow" key={r.key} data-testid={`env-${r.key}`} data-status={r.status}>
            <div style={{ minWidth: 0 }}>
              <div className="t">{t(`env.${r.key}`)}</div>
              <div className="s"><span className="ltr" style={{ overflowWrap: "anywhere" }}>{detail(r.key, r.svc)}</span></div>
            </div>
            <span className="mono faint ltr">{r.svc?.latency_ms != null && r.status !== "down" ? t("env.latency", { ms: r.svc.latency_ms }) : ""}</span>
            <span className="sev" style={{ fontSize: 12 }}><span className={`dotline dot-${r.status}`} /> {t(`env.${r.status}`)}</span>
          </div>
        ))}
      </div>
      <div className="panel-foot">
        <span>{error ? t("env.unreachableApi") : allUp ? t("env.allReady") : data ? t("env.notReady") : t("env.checking")}</span>
      </div>
    </section>
  );
}
