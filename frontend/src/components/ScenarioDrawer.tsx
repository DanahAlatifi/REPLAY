import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import type { Scenario } from "../api";
import { scenarioText } from "../lib/text";
import { IconClose } from "./Icons";
import { ScenarioRunForm } from "./ScenarioRunForm";
import { Severity } from "./StatusBadge";

export { validateParam } from "./ScenarioRunForm";

interface Props {
  scenario: Scenario;
  onClose: () => void;
  onLaunched: (runId: string) => void;
}

/** Quick-run side panel (Overview). Same form as the Scenarios page. */
export function ScenarioDrawer({ scenario, onClose, onLaunched }: Props) {
  const { t } = useTranslation();
  const text = scenarioText(t, scenario);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <div className="panel-head">
          <span className="chip">{t(`category.${scenario.category}`, { defaultValue: scenario.category })}</span>
          <button className="btn btn-quiet btn-icon" onClick={onClose} aria-label={t("common.close")}><IconClose size={16} /></button>
        </div>
        <div className="drawer-body">
          <div className="detail-head">
            <Severity level={scenario.severity} />
            <h2 id="drawer-title">{text.title}</h2>
            <p>{text.summary}</p>
          </div>
          <div className="techbox">
            <span className="label">{t("scenarios.technical")}</span>
            <span className="exc">{scenario.expected_error ?? "—"}</span>
          </div>
          <ScenarioRunForm scenario={scenario} onLaunched={onLaunched} />
        </div>
      </aside>
    </>
  );
}
