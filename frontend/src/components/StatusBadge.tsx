import { useTranslation } from "react-i18next";

import type { RunStatus, Scenario } from "../api";

export function StatusBadge({ status }: { status: RunStatus }) {
  const { t } = useTranslation();
  return (
    <span className={`badge badge-${status}`} data-status={status}>
      <span className="dot" />
      {t(`status.${status}`)}
    </span>
  );
}

const LEVEL: Record<Scenario["severity"], number> = { low: 1, medium: 2, high: 3, critical: 4 };

/** Severity as a 4-step meter plus a word: readable without relying on colour. */
export function Severity({ level }: { level: Scenario["severity"] }) {
  const { t } = useTranslation();
  const n = LEVEL[level] ?? 1;
  return (
    <span className="sev" title={`${t("severity.label")}: ${t(`severity.${level}`)}`}>
      <i aria-hidden="true">{[1, 2, 3, 4].map((i) => <b key={i} className={i <= n ? "on" : undefined} />)}</i>
      {t(`severity.${level}`)}
    </span>
  );
}
