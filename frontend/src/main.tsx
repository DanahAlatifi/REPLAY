import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";

import { App } from "./App";
import { CanBlock } from "./components/UnsavedGuard";
import "./i18n";
import "./styles.css";

// A data router, so the Scenario Builder can ask before unsaved changes are lost.
const router = createBrowserRouter([{ path: "*", element: <App /> }]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CanBlock.Provider value={true}>
      <RouterProvider router={router} />
    </CanBlock.Provider>
  </StrictMode>,
);
