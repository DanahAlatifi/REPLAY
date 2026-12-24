import { useTranslation } from "react-i18next";

import type { RunStatus, RunSummary } from "../api";

export function Node({ status }: { status: RunStatus | "end" }) {
  return <span className={`pip pip-${status}`} aria-hidden="true" />;
}

const SHOWN = 4;

/** An investigation as a line of runs, oldest first. Shape and colour both carry the result. */
export function Chain({ runs }: { runs: RunSummary[] }) {
  const { t } = useTranslation();
  const label = runs.map((r) => t(`status.${r.status}`)).join(", ");
  const hidden = Math.max(0, runs.length - SHOWN);
  return (
    <span className="chain" role="img" aria-label={`${t("common.runsCount", { count: runs.length })}: ${label}`}>
      {hidden > 0 && <span className="chain-more ltr">+{hidden}</span>}
      {runs.slice(-SHOWN).map((r) => <Node key={r.id} status={r.status} />)}
    </span>
  );
}
