import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";

import type { CustomScenario, Operation, RunSummary } from "../api";
import { App } from "../App";
import { CanBlock } from "../components/UnsavedGuard";
import i18n from "../i18n";
import { groupRuns, isInvestigation, verificationState } from "../lib/investigations";
import { envFixture, logsFixture, mockFetch, reportFixture, runFixture, scenarioFixture, statsFixture } from "./mockApi";

afterEach(() => vi.unstubAllGlobals());

const run = (id: string, over: Partial<RunSummary> = {}): RunSummary => ({ ...runFixture, id, ...over });
const at = (minute: number) => `2026-12-21T10:${String(minute).padStart(2, "0")}:00Z`;

const OPS: Operation[] = [{
  key: "unique_constraint", group: "Data integrity", title: "Test a unique constraint", description: "", outcomes: ["success", "ValidationError"],
  default_outcome: "ValidationError", handler: "replay.lab.engine.run_operation('unique_constraint')",
  params: [
    { name: "reference", type: "str", default: "DUP-100", label: "Reference", help: "", min: null, max: null, choices: null, pattern: "[A-Z0-9-]{3,20}" },
    { name: "duplicate", type: "bool", default: true, label: "Insert a duplicate", help: "", min: null, max: null, choices: null, pattern: null },
  ],
}];
const CUSTOM: CustomScenario = {
  id: "abc123", key: "custom:abc123", name: "Invoice imported twice", description: "Same reference twice", purpose: "", category: "Data integrity", severity: "high",
  operation: "unique_constraint", config: { reference: "INV-7", duplicate: true }, expected_outcome: "ValidationError", expected_message: "",
  created_at: at(0), updated_at: at(0), run_count: 0, last_run: null, plan: { handler: "", inputs: {}, expect: "ValidationError" },
};
const BUILTIN = { ...scenarioFixture, key: "unique_constraint", title: "Duplicate key", params: [{ ...OPS[0].params[0], default: "DUP-001" }] };

function backend(items: RunSummary[] = [run(runFixture.id)], over: Record<string, unknown> = {}) {
  return mockFetch({
    "/api/environment": envFixture(),
    "/api/target": { reachable: true, url: "http://odoo:8069", database: "replay_lab", server_version: "17.0", authenticated: true, addon_state: "installed", addon_version: "17.0.1.1.0", latency_ms: 5, error: null },
    "/api/analysis/provider": { mode: "rules", configured: false, provider: null, model: null, requested_provider: "none", problem: null },
    "/api/operations": OPS,
    "/api/custom-scenarios": [CUSTOM],
    "/api/scenarios/unique_constraint": BUILTIN,
    "/api/scenarios": [scenarioFixture, BUILTIN],
    "/api/stats": statsFixture,
    "/api/runs": (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return { ...runFixture, id: "launched" };
      if (url.includes("/logs")) return logsFixture;
      if (url.includes("/report")) return { ...reportFixture, run: { ...reportFixture.run, id: url.split("/")[3] } };
      if (url.includes("/analysis")) return new Response("{}", { status: 404 });
      if (/^\/api\/runs\/[^/?]+$/.test(url)) return items.find((r) => url.endsWith(r.id)) ?? { ...runFixture, id: "launched" };
      return { items, total: items.length, limit: 200, offset: 0 };
    },
    ...over,
  });
}
const open = (path = "/") => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);

describe("investigations", () => {
  const root = run("root", { created_at: at(0) });
  it("groups a run with every replay started from it", () => {
    const [group, other] = groupRuns([
      run("b", { replay_of: "a", created_at: at(2) }), run("a", { replay_of: "root", created_at: at(1) }), root, run("alone", { created_at: at(0) }),
    ]);
    expect(group.runs.map((r) => r.id)).toEqual(["root", "a", "b"]);
    expect(group.state).toBe("still_failing");
    expect(isInvestigation(group)).toBe(true);
    expect(isInvestigation(other)).toBe(false);
  });
  it("follows the backend's verification rules", () => {
    expect(verificationState(root, [])).toBe("unverified");
    expect(verificationState(root, [run("x", { status: "running" })])).toBe("in_progress");
    expect(verificationState(root, [run("x", { status: "not_reproduced" })])).toBe("verified");
    expect(verificationState(root, [run("x", { status: "infra_error" })])).toBe("inconclusive");
    const surprise = run("s", { status: "unexpected_error", error_type: "builtins.AttributeError" });
    expect(verificationState(surprise, [run("x", { status: "reproduced" })])).toBe("verified");
    expect(verificationState(surprise, [{ ...surprise, id: "x" }])).toBe("still_failing");
    expect(isInvestigation(groupRuns([surprise])[0])).toBe(true);
    expect(isInvestigation(groupRuns([run("p", { status: "passed" }), run("q", { status: "passed", replay_of: "p" })])[0])).toBe(false);
  });
});

describe("Home", () => {
  it("is the first screen and starts a replay with the inputs shown", async () => {
    const fetch = backend([run(runFixture.id, { scenario_key: "validation_error" })]);
    open();
    const row = await screen.findByTestId("launcher");
    const input = within(row).getByLabelText("Quantity");
    await userEvent.clear(input);
    await userEvent.type(input, "-9");
    await userEvent.click(within(row).getByRole("button", { name: "Run replay" }));
    await waitFor(() => expect(fetch.mock.calls.some(([, i]) => i?.method === "POST")).toBe(true));
    const post = fetch.mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ scenario_key: "validation_error", params: { quantity: -9 } });
    expect(screen.queryByTestId("stats")).toBeNull();
  });

  it("runs a custom scenario with its saved inputs, booleans included", async () => {
    const fetch = backend([run(runFixture.id, { scenario_key: CUSTOM.key })]);
    open();
    const row = await screen.findByTestId("launcher");
    expect(within(row).getByLabelText("Reference")).toHaveValue("INV-7");
    await userEvent.click(within(row).getByRole("checkbox", { name: "Insert a duplicate" }));
    await userEvent.click(within(row).getByRole("button", { name: "Run replay" }));
    await waitFor(() => expect(fetch.mock.calls.some(([, i]) => i?.method === "POST")).toBe(true));
    expect(JSON.parse(String(fetch.mock.calls.find(([, i]) => i?.method === "POST")![1]!.body)))
      .toEqual({ scenario_key: "custom:abc123", params: { reference: "INV-7", duplicate: false } });
  });

  it("lists open investigations and keeps verified ones one click away", async () => {
    backend([
      run("fixed2", { replay_of: "fixed1", status: "not_reproduced", created_at: at(9) }), run("fixed1", { created_at: at(8) }),
      run("open2", { replay_of: "open1", created_at: at(5) }), run("open1", { created_at: at(4) }), run("routine", { created_at: at(1) }),
    ]);
    open();
    const row = await screen.findByTestId("investigation");
    expect(row).toHaveAttribute("data-state", "still_failing");
    expect(await within(row).findByText(/Not analyzed yet/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show verified (1)" }));
    expect(screen.getByTestId("investigation")).toHaveAttribute("data-state", "verified");
  });

  it("guides a first-time user when nothing has run yet", async () => {
    const fetch = backend([]);
    open();
    expect(await screen.findByTestId("first-use")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Run baseline check" }));
    await waitFor(() => expect(fetch.mock.calls.some(([, i]) => String(i?.body).includes("baseline_healthcheck"))).toBe(true));
  });

  it("blocks a replay and says why when Odoo is not ready", async () => {
    backend(undefined, { "/api/environment": envFixture({ odoo: { status: "down", error: "Cannot reach Odoo" } }) });
    open();
    const row = await screen.findByTestId("launcher");
    expect(await within(row).findByText(/Odoo is not ready/)).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Run replay" })).toBeDisabled();
    expect(screen.getByTestId("env-link")).toHaveAttribute("data-status", "down");
  });

  it("is translated to Arabic", async () => {
    await i18n.changeLanguage("ar");
    backend();
    open();
    expect(await screen.findByRole("heading", { name: "أعد إنتاج مشكلة" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "تشغيل السيناريو" })).toBeInTheDocument();
  });
});

describe("navigation", () => {
  it("reaches every section, and Overview has its own page", async () => {
    backend();
    open();
    const nav = screen.getByRole("navigation", { name: "Main" });
    for (const [name, title] of [["Scenarios", "Scenarios"], ["Runs", "Runs"], ["Reports", "Reports"], ["Environment", "Local Odoo 17 is ready for replays"], ["Overview", "Overview"], ["Home", "Reproduce an issue"]]) {
      await userEvent.click(within(nav).getByRole("link", { name }));
      expect(await screen.findByRole("heading", { level: 1, name: title })).toBeInTheDocument();
      expect(document.title).toContain("REPLAY");
    }
  });
});

describe("Scenario library", () => {
  it("lists custom and built-in scenarios together and filters them", async () => {
    backend();
    open("/scenarios?s=custom:abc123");
    const list = await screen.findByTestId("scenario-list");
    expect(await within(list).findByText("Invoice imported twice")).toBeInTheDocument();
    expect(within(list).getByText("Duplicate key")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Invoice imported twice" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit scenario" })).toHaveAttribute("href", "/builder?id=abc123");
    await userEvent.click(screen.getByRole("button", { name: "Built-in 2" }));
    expect(within(list).queryByText("Invoice imported twice")).toBeNull();
  });

  it("opens the Builder with a built-in scenario as a starting point", async () => {
    backend();
    open("/builder?from=unique_constraint");
    await waitFor(() => expect(screen.getByLabelText("Reference")).toHaveValue("DUP-001"));
    expect(screen.getByLabelText("Name")).toHaveValue("Duplicate key");
    expect(screen.getByRole("button", { name: "Create scenario" })).toBeEnabled();
  });
});

describe("unsaved Builder changes", () => {
  beforeAll(() => {
    // jsdom has no modal dialogs.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  });
  it("asks before leaving and keeps the work when cancelled", async () => {
    backend();
    const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/builder"] });
    render(<CanBlock.Provider value={true}><RouterProvider router={router} /></CanBlock.Provider>);
    const name = await screen.findByLabelText("Name");
    await waitFor(() => expect(screen.getByLabelText("Reference")).toBeInTheDocument());
    await userEvent.type(name, "Draft");
    await userEvent.click(screen.getByRole("link", { name: "Runs" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(router.state.location.pathname).toBe("/builder");
    expect(screen.getByLabelText("Name")).toHaveValue("Draft");
    await userEvent.click(screen.getByRole("link", { name: "Runs" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/runs"));
  });
});

describe("Environment page", () => {
  it("suggests a command that fits the problem", async () => {
    backend(undefined, { "/api/environment": envFixture({ odoo: { status: "degraded", addon_state: "uninstalled" } }) });
    open("/environment");
    await waitFor(() => expect(screen.getByTestId("env-help")).toHaveAttribute("data-help", "addon"));
    expect(screen.getByText("docker compose run --rm odoo-init")).toBeInTheDocument();
  });
});
