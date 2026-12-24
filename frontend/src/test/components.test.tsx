import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { EnvironmentPanel, EnvironmentProvider } from "../components/Environment";
import { ScenarioDrawer, validateParam } from "../components/ScenarioDrawer";
import { StatusBadge } from "../components/StatusBadge";
import { Overview } from "../pages/Overview";
import { Reports } from "../pages/Reports";
import { RunDetail } from "../pages/RunDetail";
import { Runs } from "../pages/Runs";
import { envFixture, logsFixture, mockFetch, reportFixture, runFixture, scenarioFixture, statsFixture } from "./mockApi";

afterEach(() => vi.unstubAllGlobals());
const notFound = () => new Response(JSON.stringify({ detail: "No analysis" }), { status: 404 });

describe("StatusBadge", () => {
  it("renders translated labels", () => {
    render(<StatusBadge status="not_reproduced" />);
    expect(screen.getByText("Not reproduced")).toHaveClass("badge-not_reproduced");
  });
});

describe("validateParam", () => {
  const spec = scenarioFixture.params[0];
  it("enforces integer bounds", () => {
    expect(validateParam(spec, "-5")).toEqual({ value: -5 });
    expect(validateParam(spec, "3").error).toMatch("-1");
    expect(validateParam(spec, "abc").error).toBeTruthy();
  });
  it("enforces string patterns", () => {
    const ref = { ...spec, type: "str" as const, pattern: "[A-Z0-9-]{3,20}", min: null, max: null };
    expect(validateParam(ref, "INV-1").value).toBe("INV-1");
    expect(validateParam(ref, "bad ref").error).toBeTruthy();
  });
});

describe("ScenarioDrawer", () => {
  it("blocks invalid input and launches valid runs with real parameters", async () => {
    const fetch = mockFetch({ "/api/runs": { ...runFixture, id: "new-run" } });
    const onLaunched = vi.fn();
    render(<ScenarioDrawer scenario={scenarioFixture} onClose={() => {}} onLaunched={onLaunched} />);
    const input = screen.getByLabelText("Quantity");
    const button = screen.getByRole("button", { name: /run replay/i });

    await userEvent.clear(input);
    await userEvent.type(input, "7");
    expect(button).toBeDisabled();
    expect(screen.getByText("Must be at most -1")).toBeInTheDocument();

    await userEvent.clear(input);
    await userEvent.type(input, "-12");
    await userEvent.click(button);
    await waitFor(() => expect(onLaunched).toHaveBeenCalledWith("new-run"));
    const body = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(body).toEqual({ scenario_key: "validation_error", params: { quantity: -12 } });
  });
});

function renderRun() {
  return render(
    <MemoryRouter initialEntries={[`/runs/${runFixture.id}`]}>
      <Routes><Route path="/runs/:id" element={<RunDetail />} /></Routes>
    </MemoryRouter>,
  );
}

describe("RunDetail page", () => {
  it("separates the human explanation from raw evidence", async () => {
    mockFetch({
      [`/api/runs/${runFixture.id}/logs`]: logsFixture,
      [`/api/runs/${runFixture.id}/analysis`]: notFound,
      [`/api/runs/${runFixture.id}`]: runFixture,
    });
    renderRun();
    expect(await screen.findByTestId("explanation")).toHaveTextContent(
      "The incident was reproduced. Odoo raised ZeroDivisionError, which matches the expected ZeroDivisionError.",
    );
    expect(screen.getByTestId("observed-error")).toHaveTextContent("builtins.ZeroDivisionError");
    expect(screen.getByText("float division by zero")).toBeInTheDocument();
    // Opens on the server traceback, which ends in the code that failed.
    expect(screen.getByTestId("traceback")).toHaveTextContent("server tb");
    await userEvent.click(screen.getByRole("tab", { name: "RPC traceback" }));
    expect(screen.getByTestId("traceback")).toHaveTextContent("ZeroDivisionError: float division by zero");

    await userEvent.click(screen.getByRole("tab", { name: /execution log/i }));
    await waitFor(() => expect(screen.getByTestId("logs").children).toHaveLength(2));
    expect(screen.getByRole("link", { name: "Open report" })).toHaveAttribute("href", `/reports/${runFixture.id}`);
  });

  it("re-runs through the replay endpoint", async () => {
    const fetch = mockFetch({
      [`/api/runs/${runFixture.id}/replay`]: { ...runFixture, id: "next-run" },
      [`/api/runs/${runFixture.id}/logs`]: logsFixture,
      [`/api/runs/${runFixture.id}/analysis`]: notFound,
      [`/api/runs/${runFixture.id}`]: runFixture,
    });
    renderRun();
    await userEvent.click(await screen.findByRole("button", { name: /run again/i }));
    await waitFor(() =>
      expect(fetch.mock.calls.some(([u, init]) => String(u).endsWith("/replay") && init?.method === "POST")).toBe(true),
    );
  });

  it("shows a translated not-found state", async () => {
    mockFetch({});
    renderRun();
    expect(await screen.findByText("This run is not available")).toBeInTheDocument();
  });
});

describe("Runs page", () => {
  it("lists runs from the backend and filters by status", async () => {
    const fetch = mockFetch({
      "/api/scenarios": [scenarioFixture],
      "/api/runs": { items: [runFixture], total: 1, limit: 20, offset: 0 },
    });
    render(<MemoryRouter><Runs /></MemoryRouter>);
    expect(await screen.findByText("Unhandled server exception")).toBeInTheDocument();
    expect(screen.getByText("ZeroDivisionError")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Reproduced" }));
    await waitFor(() => expect(fetch.mock.calls.some(([u]) => String(u).includes("status=reproduced"))).toBe(true));
  });

  it("reads filters from the URL", async () => {
    const fetch = mockFetch({
      "/api/scenarios": [scenarioFixture],
      "/api/runs": { items: [], total: 0, limit: 20, offset: 0 },
    });
    render(<MemoryRouter initialEntries={["/runs?scenario=zero_division"]}><Routes><Route path="/runs" element={<Runs />} /></Routes></MemoryRouter>);
    await waitFor(() => expect(fetch.mock.calls.some(([u]) => String(u).includes("scenario_key=zero_division"))).toBe(true));
    expect(await screen.findByText("No runs match these filters.")).toBeInTheDocument();
  });
});

describe("Reports page", () => {
  it("shows a readable report with Markdown and JSON downloads", async () => {
    mockFetch({
      [`/api/runs/${runFixture.id}/report`]: reportFixture,
      "/api/scenarios": [scenarioFixture],
      "/api/runs": { items: [runFixture], total: 1, limit: 20, offset: 0 },
    });
    render(<MemoryRouter><Reports /></MemoryRouter>);
    const md = await screen.findByRole("link", { name: /markdown/i });
    expect(md).toHaveAttribute("href", `/api/runs/${runFixture.id}/report?format=markdown`);
    expect(screen.getByRole("link", { name: "JSON" })).toHaveAttribute("href", `/api/runs/${runFixture.id}/report?format=json`);
    const report = await screen.findByTestId("report");
    expect(within(report).getByText("float division by zero")).toBeInTheDocument();
    expect(within(report).getByText(/POST \/api\/runs/)).toBeInTheDocument();
  });
});

describe("Environment status", () => {
  const renderPanel = () => render(<EnvironmentProvider><EnvironmentPanel /></EnvironmentProvider>);

  it("shows each service as ready only when its live check is up", async () => {
    mockFetch({ "/api/environment": envFixture() });
    renderPanel();
    await waitFor(() => expect(screen.getByTestId("env-odoo")).toHaveAttribute("data-status", "up"));
    expect(screen.getByTestId("env-database")).toHaveAttribute("data-status", "up");
    expect(screen.getByTestId("env-api")).toHaveAttribute("data-status", "up");
    expect(screen.getByText("All services ready")).toBeInTheDocument();
  });

  it("never shows Odoo ready when it is down", async () => {
    mockFetch({ "/api/environment": envFixture({ odoo: { status: "down", error: "Cannot reach Odoo at http://odoo:8069" } }) });
    renderPanel();
    const odoo = await screen.findByTestId("env-odoo");
    await waitFor(() => expect(odoo).toHaveAttribute("data-status", "down"));
    expect(within(odoo).getByText("Unavailable")).toBeInTheDocument();
    expect(within(odoo).queryByText("Ready")).toBeNull();
  });

  it("does not call PostgreSQL ready when the backend runs on SQLite", async () => {
    mockFetch({ "/api/environment": envFixture({ database: { engine: "sqlite", version: "3.45" } }) });
    renderPanel();
    await waitFor(() => expect(screen.getByTestId("env-database")).toHaveAttribute("data-status", "degraded"));
  });

  it("marks everything unavailable when the API cannot be reached", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    renderPanel();
    await waitFor(() => expect(screen.getByTestId("env-api")).toHaveAttribute("data-status", "down"));
    expect(screen.getByTestId("env-odoo")).toHaveAttribute("data-status", "down");
    expect(screen.getByTestId("env-database")).toHaveAttribute("data-status", "down");
    expect(screen.queryByText("Ready")).toBeNull();
  });
});

describe("Overview", () => {
  it("renders statistics and today's activity from backend data", async () => {
    const todayRun = { ...runFixture, created_at: new Date().toISOString() };
    mockFetch({
      "/api/stats": statsFixture,
      "/api/runs": { items: [todayRun], total: 1, limit: 50, offset: 0 },
      "/api/scenarios": [scenarioFixture],
      "/api/environment": envFixture(),
    });
    render(<MemoryRouter><EnvironmentProvider><Overview /></EnvironmentProvider></MemoryRouter>);
    await waitFor(() => expect(screen.getByTestId("stat-total")).toHaveTextContent("12"));
    expect(screen.getByTestId("stat-reproduced")).toHaveTextContent("8");
    expect(screen.getByTestId("stat-passed")).toHaveTextContent("2");
    expect(screen.getByTestId("stat-failed")).toHaveTextContent("1");
    expect(within(screen.getByTestId("today")).getByText("Unhandled server exception")).toBeInTheDocument();
  });
});
