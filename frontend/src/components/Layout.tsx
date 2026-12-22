import { NavLink, Outlet } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { EnvironmentProvider, EnvironmentRail } from "./Environment";
import { IconBuilder, IconHistory, IconOverview, IconReports, IconScenarios, Logo } from "./Icons";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { ToastProvider } from "./Toast";

export function Layout() {
  const { t } = useTranslation();
  return (
    <EnvironmentProvider>
      <ToastProvider>
        <div className="shell">
          <aside className="rail">
            <NavLink to="/" className="brand" aria-label="REPLAY">
              <span className="brand-mark"><Logo size={16} /></span>
              <span>
                <div className="brand-name">REPLAY</div>
                <div className="brand-sub">{t("app.tagline")}</div>
              </span>
            </NavLink>
            <nav className="nav" aria-label={t("nav.workspace")}>
              <span className="label">{t("nav.workspace")}</span>
              <NavLink to="/" end><IconOverview size={16} /> {t("nav.overview")}</NavLink>
              <NavLink to="/scenarios"><IconScenarios size={16} /> {t("nav.scenarios")}</NavLink>
              <NavLink to="/builder"><IconBuilder size={16} /> {t("nav.builder")}</NavLink>
              <NavLink to="/runs"><IconHistory size={16} /> {t("nav.history")}</NavLink>
              <NavLink to="/reports"><IconReports size={16} /> {t("nav.reports")}</NavLink>
            </nav>
            <div className="rail-foot">
              <div className="rail-section">
                <span className="label">{t("nav.environment")}</span>
                <EnvironmentRail />
              </div>
              <div className="rail-section">
                <span className="label">{t("lang.label")}</span>
                <LanguageSwitcher />
              </div>
            </div>
          </aside>
          <main className="main">
            <Outlet />
          </main>
        </div>
      </ToastProvider>
    </EnvironmentProvider>
  );
}

export function PageHead({ title, subtitle, crumb, actions }: {
  title: React.ReactNode; subtitle?: React.ReactNode; crumb?: React.ReactNode; actions?: React.ReactNode;
}) {
  return (
    <header className="page-head">
      <div style={{ minWidth: 0 }}>
        {crumb}
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}
