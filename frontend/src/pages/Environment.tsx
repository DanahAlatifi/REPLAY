import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api";
import { useEnvironment, useEnvironmentState, useServiceDetail, useServiceRows } from "../components/Environment";
import { IconPlay } from "../components/Icons";
import { formatTime } from "../lib/format";
import { useTitle } from "../lib/title";
import { usePoll } from "../lib/usePoll";
import { useQuickRun } from "./Home";

function Command({ text }: { text: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable: the command can still be selected */
    }
  }
  return (
    <div className="cmd">
      <code dir="ltr">{text}</code>
      <button className="btn btn-ghost" onClick={copy}>{copied ? t("common.copied") : t("env.copyCommand")}</button>
    </div>
  );
}

/** The one Odoo target REPLAY is configured for. Read-only: its settings live in .env. */
export function Environment() {
  const { t, i18n } = useTranslation();
  useTitle(t("nav.environment"));
  const { data, error } = useEnvironment();
  const rows = useServiceRows();
  const env = useEnvironmentState();
  const detail = useServiceDetail();
  const target = usePoll(() => api.target(), [data?.checked_at ?? ""]);
  const provider = usePoll(() => api.analysisProvider(), []);
  const quick = useQuickRun();

  const odoo = rows.find((r) => r.key === "odoo");
  const database = rows.find((r) => r.key === "database");
  const addon = odoo?.svc?.addon_state;
  // One suggestion at a time, for the first thing that is wrong.
  const help = error ? "api"
    : odoo?.status === "degraded" && addon && addon !== "installed" ? "addon"
    : odoo?.status === "down" || odoo?.status === "degraded" ? "odoo"
    : database?.status === "down" ? "database"
    : "stale";
  const commands: Record<string, string> = {
    api: "docker compose logs backend",
    addon: "docker compose run --rm odoo-init",
    odoo: "docker compose logs odoo-init odoo",
    database: "docker compose logs db",
    stale: "docker compose restart odoo",
  };
  const settings: [string, string | null | undefined][] = [
    [t("env.cfg.url"), target.data?.url],
    [t("env.cfg.database"), target.data?.database],
    [t("env.cfg.addon"), target.data?.addon_version],
    [t("env.cfg.store"), database?.svc?.detail],
    [t("env.cfg.analysis"), provider.data && (provider.data.mode === "ai" ? `${provider.data.provider} · ${provider.data.model}` : t("env.cfg.rules"))],
  ];

  return (
    <div className="split split-home">
      <div className="pane">
        <div className="head-row">
          <div>
            <h1>{t(`env.headline.${env.status}`)}</h1>
            <p>{data && `${t("env.checkedAt", { time: formatTime(data.checked_at, i18n.language) })}. `}{t("env.repeat")}</p>
          </div>
          <button className="btn btn-primary" onClick={() => quick.start("baseline_healthcheck")} disabled={quick.busy || !!quick.blocked}><IconPlay size={12} /> {t("env.runBaseline")}</button>
        </div>
        <table className="table stack">
          <thead><tr><th>{t("env.service")}</th><th>{t("env.state")}</th><th>{t("env.detail")}</th><th className="num">{t("env.response")}</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} data-testid={`service-${r.key}`}>
                <td className="cell-title">{t(`env.${r.key}`)}</td>
                <td className="nowrap"><span className={`dotline dot-${r.status}`} style={{ marginInlineEnd: 8 }} /><span className={`state-${r.status}`}>{t(`env.${r.status}`)}</span></td>
                <td className="primary"><span className="ltr" style={{ overflowWrap: "anywhere" }}>{detail(r.key, r.svc)}</span></td>
                <td className="num mono ltr">{r.svc?.latency_ms != null && r.status !== "down" ? t("env.latency", { ms: r.svc.latency_ms }) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <section data-testid="env-help" data-help={help}>
          <h2>{t(`env.help.${help}.title`)}</h2>
          <p className="muted" style={{ marginTop: 4, maxWidth: 660 }}>{t(`env.help.${help}.text`)}</p>
          <Command text={commands[help]} />
          {help === "addon" && <Command text={commands.stale} />}
        </section>
      </div>
      <aside className="pane-side">
        <section>
          <h2>{t("env.config")}</h2>
          <dl className="facts" style={{ padding: 0, gap: 10, marginTop: 10 }}>
            {settings.map(([k, v]) => <div key={k}><dt>{k}</dt><dd><span className="mono ltr">{v || "—"}</span></dd></div>)}
          </dl>
          <p className="muted" style={{ fontSize: 13, margin: "16px 0 0" }}>{t("env.configNote")}</p>
        </section>
      </aside>
    </div>
  );
}
