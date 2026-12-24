import { Link, Route, Routes } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { Layout, PageHead } from "./components/Layout";
import { Builder } from "./pages/Builder";
import { Environment } from "./pages/Environment";
import { Home } from "./pages/Home";
import { Overview } from "./pages/Overview";
import { Reports } from "./pages/Reports";
import { RunDetail } from "./pages/RunDetail";
import { Runs } from "./pages/Runs";
import { Scenarios } from "./pages/Scenarios";

function NotFound() {
  const { t } = useTranslation();
  return (
    <div className="page">
      <PageHead title={t("errors.pageNotFound")} />
      <Link to="/" className="link">{t("errors.backHome")}</Link>
    </div>
  );
}

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="scenarios" element={<Scenarios />} />
        <Route path="builder" element={<Builder />} />
        <Route path="runs" element={<Runs />} />
        <Route path="runs/:id" element={<RunDetail />} />
        <Route path="reports" element={<Reports />} />
        <Route path="reports/:id" element={<Reports />} />
        <Route path="environment" element={<Environment />} />
        <Route path="overview" element={<Overview />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
