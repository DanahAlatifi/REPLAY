import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { ConfirmProvider } from "./Confirm";
import { EnvironmentLink, EnvironmentProvider } from "./Environment";
import { Logo } from "./Icons";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { ToastProvider } from "./Toast";

export function Layout() {
  const { t } = useTranslation();
  // The Builder is part of the scenario library, so its tab stays marked there.
  const inBuilder = useLocation().pathname.startsWith("/builder");
  return (
    <EnvironmentProvider>
      <ToastProvider>
        <ConfirmProvider>
          <div className="shell">
            <header className="topbar">
              <NavLink to="/" className="brand" aria-label="REPLAY"><Logo size={20} /> REPLAY</NavLink>
              <nav className="nav" aria-label={t("nav.main")}>
                <NavLink to="/" end>{t("nav.home")}</NavLink>
                <NavLink to="/scenarios" className={({ isActive }) => (isActive || inBuilder ? "active" : "")}>{t("nav.scenarios")}</NavLink>
                <NavLink to="/runs">{t("nav.history")}</NavLink>
                <NavLink to="/reports">{t("nav.reports")}</NavLink>
                <NavLink to="/environment">{t("nav.environment")}</NavLink>
                <NavLink to="/overview">{t("nav.overview")}</NavLink>
              </nav>
              <div className="bar-end">
                <EnvironmentLink />
                <LanguageSwitcher />
              </div>
            </header>
            <main className="main">
              <Outlet />
            </main>
          </div>
        </ConfirmProvider>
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
