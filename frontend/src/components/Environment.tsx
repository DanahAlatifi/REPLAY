import { createContext, useContext, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { api, type EnvironmentHealth, type ServiceHealth } from "../api";
import { firstToken, formatTime } from "../lib/format";
import { usePoll } from "../lib/usePoll";

type EnvState = { data: EnvironmentHealth | null; error: unknown; loading: boolean };
const EnvContext = createContext<EnvState>({ data: null, error: null, loading: true });

/** Polls GET /api/environment once for the whole app (sidebar + overview share it). */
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

export function EnvironmentRail() {
  const { t } = useTranslation();
  const rows = useServiceRows();
  return (
    <div className="rail-env" data-testid="env-rail">
      {rows.map((r) => (
        <div className="row" key={r.key} title={`${t(`env.${r.key}`)}: ${t(`env.${r.status}`)}`}>
          <span className={`dotline dot-${r.status}`} />
          <span>{t(`env.${r.key}`)}</span>
        </div>
      ))}
    </div>
  );
}

export function EnvironmentPanel() {
  const { t, i18n } = useTranslation();
  const { data, error } = useEnvironment();
  const rows = useServiceRows();
  const allUp = rows.every((r) => r.status === "up");

  function detail(key: ServiceHealth["key"], svc: ServiceHealth | null): string {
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
  }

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
