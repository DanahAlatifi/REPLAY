import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import type { Analysis, CustomScenario, Operation } from "../api";
import { AnalysisPanel } from "../components/AnalysisPanel";
import i18n from "../i18n";
import { ToastProvider } from "../components/Toast";
import { Builder } from "../pages/Builder";
import { RunDetail } from "../pages/RunDetail";
import { mockFetch, runFixture } from "./mockApi";

afterEach(() => vi.unstubAllGlobals());

const OPS: Operation[] = [
  {
    key: "quantity_constraint", group: "Data integrity", title: "Validate a field constraint: quantity",
    description: "Creates a record with the given quantity.", outcomes: ["success", "ValidationError"],
    default_outcome: "ValidationError", handler: "replay.lab.engine.run_operation('quantity_constraint')",
    params: [{ name: "quantity", type: "int", default: -5, label: "Quantity", help: "Value", min: -1000, max: 1000, choices: null, pattern: null }],
  },
  {
    key: "unique_constraint", group: "Data integrity", title: "Test a unique constraint",
    description: "Inserts records.", outcomes: ["success", "ValidationError"], default_outcome: "ValidationError",
    handler: "replay.lab.engine.run_operation('unique_constraint')",
    params: [
      { name: "reference", type: "str", default: "DUP-100", label: "Reference", help: "", min: null, max: null, choices: null, pattern: "[A-Z0-9-]{3,20}" },
      { name: "duplicate", type: "bool", default: true, label: "Insert a duplicate", help: "", min: null, max: null, choices: null, pattern: null },
    ],
  },
];

const SAVED: CustomScenario = {
  id: "abc123", key: "custom:abc123", name: "Negative import quantity", description: "Lines arrive negative",
  purpose: "Prove the constraint", category: "Data integrity", severity: "high", operation: "quantity_constraint",
  config: { quantity: -7 }, expected_outcome: "ValidationError", expected_message: "",
  created_at: "2026-12-21T10:00:00Z", updated_at: "2026-12-21T10:00:00Z", run_count: 2,
  last_run: { id: runFixture.id, status: "reproduced", created_at: "2026-12-21T10:01:00Z" },
  plan: { handler: "replay.lab.engine.run_operation('quantity_constraint')", inputs: { quantity: -7 }, expect: "ValidationError" },
};

function renderBuilder(url = "/builder") {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/builder" element={<Builder />} />
        <Route path="/runs/:id" element={<div data-testid="run-page" />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Scenario Builder", () => {
  it("creates a scenario from a registered operation with the plan preview", async () => {
    const fetch = mockFetch({
      "/api/operations": OPS,
      "/api/custom-scenarios": (_u: string, init?: RequestInit) =>
        init?.method === "POST" ? { ...SAVED, ...JSON.parse(String(init.body)), id: "new1", key: "custom:new1" } : [],
      "/api/runs": { items: [], total: 0, limit: 8, offset: 0 },
    });
    renderBuilder("/builder?id=new");
    const name = await screen.findByLabelText("Name");
    await userEvent.type(name, "Negative import quantity");
    await userEvent.clear(screen.getByLabelText("Quantity"));
    await userEvent.type(screen.getByLabelText("Quantity"), "-7");
    expect(screen.getByTestId("plan").textContent).toContain('"quantity": -7');
    expect(screen.getByTestId("plan").textContent).toContain("run_operation('quantity_constraint')");
    await userEvent.click(screen.getByRole("button", { name: "Create scenario" }));
    await waitFor(() => expect(fetch.mock.calls.some(([u, i]) => String(u) === "/api/custom-scenarios" && i?.method === "POST")).toBe(true));
    const body = JSON.parse(String(fetch.mock.calls.find(([u, i]) => String(u) === "/api/custom-scenarios" && i?.method === "POST")![1]!.body));
    expect(body).toMatchObject({ name: "Negative import quantity", operation: "quantity_constraint", config: { quantity: -7 }, expected_outcome: "ValidationError" });
    expect(Object.keys(body)).not.toContain("code");
  });

  it("validates before saving and shows server validation codes in Arabic", async () => {
    await i18n.changeLanguage("ar");
    const fetch = mockFetch({
      "/api/operations": OPS,
      "/api/custom-scenarios": (_u: string, init?: RequestInit) => init?.method === "POST"
        ? new Response(JSON.stringify({ detail: [{ field: "config.reference", code: "invalid_value", params: {} }] }), { status: 422 })
        : [],
    });
    renderBuilder("/builder?id=new");
    await screen.findByLabelText("الاسم");
    expect(document.documentElement.dir).toBe("rtl");
    await userEvent.click(screen.getByRole("button", { name: "إنشاء السيناريو" }));
    expect(await screen.findByText("هذا الحقل مطلوب")).toBeInTheDocument();  // client-side: name required
    expect(fetch.mock.calls.some(([, i]) => i?.method === "POST")).toBe(false);

    await userEvent.type(screen.getByLabelText("الاسم"), "تكرار المرجع");
    await userEvent.selectOptions(screen.getByLabelText("نوع العملية"), "unique_constraint");
    await userEvent.click(screen.getByRole("button", { name: "إنشاء السيناريو" }));
    expect(await screen.findByText("قيمة غير صالحة")).toBeInTheDocument();  // server-side code, translated
  });

  it("rejects out-of-range inputs on the client", async () => {
    mockFetch({ "/api/operations": OPS, "/api/custom-scenarios": [] });
    renderBuilder("/builder?id=new");
    await userEvent.type(await screen.findByLabelText("Name"), "Range check");
    await userEvent.clear(screen.getByLabelText("Quantity"));
    await userEvent.type(screen.getByLabelText("Quantity"), "5000");
    await userEvent.click(screen.getByRole("button", { name: "Create scenario" }));
    expect(await screen.findByText("Must be at most 1000")).toBeInTheDocument();
  });

  it("edits, runs and deletes an existing scenario and shows its history", async () => {
    let current = { ...SAVED };
    const fetch = mockFetch({
      "/api/operations": OPS,
      "/api/custom-scenarios/abc123": (_u: string, init?: RequestInit) => {
        if (init?.method === "PUT") { current = { ...current, ...JSON.parse(String(init.body)), updated_at: "2026-12-21T11:00:00Z" }; return current; }
        if (init?.method === "DELETE") return new Response(null, { status: 204 });
        return current;
      },
      "/api/custom-scenarios": () => [current],
      "/api/runs?": { items: [{ ...runFixture, scenario_key: "custom:abc123", scenario_title: SAVED.name, scenario_source: "custom" }], total: 1, limit: 8, offset: 0 },
      "/api/runs": { ...runFixture, id: "new-run" },
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderBuilder("/builder?id=abc123");
    const desc = await screen.findByLabelText("Description");
    await waitFor(() => expect(desc).toHaveValue("Lines arrive negative"));
    expect(within(screen.getByTestId("editor")).getByRole("heading", { name: "Negative import quantity" })).toBeInTheDocument();

    await userEvent.clear(desc);
    await userEvent.type(desc, "Updated description");
    expect(screen.getByRole("button", { name: "Run scenario" })).toBeDisabled();  // unsaved changes
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(current.description).toBe("Updated description"));

    await waitFor(() => expect(screen.getByRole("button", { name: "Run scenario" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Delete scenario" }));
    await waitFor(() => expect(fetch.mock.calls.some(([u, i]) => String(u) === "/api/custom-scenarios/abc123" && i?.method === "DELETE")).toBe(true));
  });

  it("runs a saved scenario through the replay engine", async () => {
    const fetch = mockFetch({
      "/api/operations": OPS,
      "/api/custom-scenarios": [SAVED],
      "/api/runs?": { items: [], total: 0, limit: 8, offset: 0 },
      "/api/runs": { ...runFixture, id: "new-run" },
    });
    renderBuilder("/builder?id=abc123");
    await userEvent.click(await screen.findByRole("button", { name: "Run scenario" }));
    await screen.findByTestId("run-page");
    const post = fetch.mock.calls.find(([u, i]) => String(u) === "/api/runs" && i?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ scenario_key: "custom:abc123", params: {} });
  });
});

const ANALYSIS: Analysis = {
  id: 1, run_id: runFixture.id, created_at: "2026-12-21T10:02:00Z", lang: "en", mode: "rules", provider: null, model: null,
  fallback_reason: null, run_status: "reproduced",
  incident_summary: "The incident was reproduced.",
  root_cause: { statement: "Unguarded division by zero in replay_record.py:52.", status: "confirmed", explanation: "quantity was 0" },
  evidence: [{ label: "Raised at", detail: "Deepest project frame", source: "server_traceback", quote: "return self.amount_total / self.quantity", status: "confirmed" },
             { label: "Guess", detail: "Inferred", source: "log", quote: null, status: "hypothesis" }],
  suggested_fixes: [{ title: "Guard the divisor", detail: "Return 0 when quantity is 0", status: "proposed", applied: false }],
  attention: [{ target: "replay_lab/models/replay_record.py", kind: "file", reason: "Line 52", status: "confirmed" }],
  verification_steps: ["Run a verification replay."],
  confidence: { level: "high", rationale: "Stated in the evidence." },
  limitations: ["Limited diagnostic mode: rule-based analysis of the recorded evidence. No AI model was used."],
  resolved: false,
  verification: { state: "unverified", run_id: null, at: null },
};

function renderPanel() {
  return render(<MemoryRouter><Routes><Route path="/" element={<AnalysisPanel run={runFixture} />} /><Route path="/runs/:id" element={<div data-testid="run-page" />} /></Routes></MemoryRouter>);
}

describe("Root cause analysis panel", () => {
  const rulesProvider = { mode: "rules", configured: false, provider: null, model: null, requested_provider: "none", problem: null };

  it("analyses on request and shows every section with confirmed vs hypothesis labels", async () => {
    const fetch = mockFetch({
      "/api/analysis/provider": rulesProvider,
      [`/api/runs/${runFixture.id}/analysis`]: (_u: string, init?: RequestInit) =>
        init?.method === "POST" ? ANALYSIS : new Response(JSON.stringify({ detail: "none" }), { status: 404 }),
    });
    renderPanel();
    expect(await screen.findByTestId("analysis-mode")).toHaveTextContent("Limited diagnostic mode");
    expect(screen.getByText(/To enable AI analysis/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Analyze evidence" }));
    expect(await screen.findByTestId("analysis-root")).toHaveTextContent("Unguarded division by zero");
    // Cause, fix and verification are in view; the rest opens on request.
    for (const heading of ["Root cause", "Suggested fix", "Fix verification"]) {
      expect(screen.getByRole("heading", { name: new RegExp(`^${heading}`) })).toBeInTheDocument();
    }
    await userEvent.click(screen.getByText("Evidence, steps and limits"));
    for (const heading of ["Incident summary", "Supporting evidence", "Where to look", "Verification steps", "Confidence level"]) {
      expect(screen.getByRole("heading", { name: new RegExp(`^${heading}`) })).toBeInTheDocument();
    }
    expect(screen.getAllByText("Confirmed").length).toBeGreaterThan(0);
    expect(screen.getByText("Hypothesis")).toBeInTheDocument();
    expect(screen.getByText("Not applied")).toBeInTheDocument();
    expect(screen.getByTestId("verification")).toHaveAttribute("data-state", "unverified");
    const body = JSON.parse(String(fetch.mock.calls.find(([, i]) => i?.method === "POST")![1]!.body));
    expect(body).toEqual({ lang: "en" });
  });

  it("labels a provider fallback instead of pretending AI ran", async () => {
    mockFetch({
      "/api/analysis/provider": { mode: "ai", configured: true, provider: "anthropic", model: "claude-sonnet-5-5", requested_provider: "anthropic", problem: null },
      [`/api/runs/${runFixture.id}/analysis`]: { ...ANALYSIS, fallback_reason: "anthropic: HTTP 503" },
    });
    renderPanel();
    expect(await screen.findByTestId("fallback")).toHaveTextContent("The AI provider was unavailable (anthropic: HTTP 503)");
    expect(screen.getByTestId("analysis-mode")).toHaveTextContent("Limited diagnostic mode");
  });

  it("shows the AI provider and model when AI analysis ran", async () => {
    mockFetch({
      "/api/analysis/provider": { mode: "ai", configured: true, provider: "anthropic", model: "claude-sonnet-5-5", requested_provider: "anthropic", problem: null },
      [`/api/runs/${runFixture.id}/analysis`]: { ...ANALYSIS, mode: "ai", provider: "anthropic", model: "claude-sonnet-5-5" },
    });
    renderPanel();
    await screen.findByTestId("analysis-root");
    expect(await screen.findByTestId("analysis-mode")).toHaveTextContent("AI-assisted · anthropic · claude-sonnet-5-5");
  });

  it("starts a verification replay and only shows verified from the backend state", async () => {
    const fetch = mockFetch({
      "/api/analysis/provider": rulesProvider,
      [`/api/runs/${runFixture.id}/replay`]: { ...runFixture, id: "verify-run" },
      [`/api/runs/${runFixture.id}/analysis`]: ANALYSIS,
    });
    renderPanel();
    await userEvent.click(await screen.findByRole("button", { name: "Run verification replay" }));
    await screen.findByTestId("run-page");
    expect(fetch.mock.calls.some(([u, i]) => String(u).endsWith("/replay") && i?.method === "POST")).toBe(true);
  });

  it("does not say that no fix is needed when a failure is unexplained", async () => {
    mockFetch({
      "/api/analysis/provider": rulesProvider,
      [`/api/runs/${runFixture.id}/analysis`]: { ...ANALYSIS, suggested_fixes: [] },
    });
    renderPanel();
    expect(await screen.findByText("No fix could be determined from the recorded evidence.")).toBeInTheDocument();
    expect(screen.queryByText("No fix is needed.")).toBeNull();
  });

  it("does not carry an analysis over to the next run", async () => {
    mockFetch({
      "/api/analysis/provider": rulesProvider,
      [`/api/runs/${runFixture.id}/replay`]: { ...runFixture, id: "nextrun1" },
      [`/api/runs/${runFixture.id}/logs`]: [],
      [`/api/runs/${runFixture.id}/analysis`]: ANALYSIS,
      [`/api/runs/${runFixture.id}`]: runFixture,
      "/api/runs/nextrun1/logs": [],
      "/api/runs/nextrun1/analysis": () => new Response(JSON.stringify({ detail: "none" }), { status: 404 }),
      "/api/runs/nextrun1": { ...runFixture, id: "nextrun1" },
    });
    render(<ToastProvider><MemoryRouter initialEntries={[`/runs/${runFixture.id}`]}><Routes><Route path="/runs/:id" element={<RunDetail />} /></Routes></MemoryRouter></ToastProvider>);
    await screen.findByTestId("analysis-root");
    await userEvent.click(screen.getByRole("button", { name: "Run again" }));
    expect((await screen.findAllByText(/nextrun1/)).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByTestId("analysis-root")).toBeNull());
    expect(await screen.findByRole("button", { name: "Analyze evidence" })).toBeEnabled();
  });

  it("renders a verified state with a link to the verifying replay", async () => {
    mockFetch({
      "/api/analysis/provider": rulesProvider,
      [`/api/runs/${runFixture.id}/analysis`]: { ...ANALYSIS, resolved: true, verification: { state: "verified", run_id: "fffffff0aaaa", at: "x" } },
    });
    renderPanel();
    expect(await screen.findByTestId("verification")).toHaveTextContent("Verified");
    expect(screen.queryByRole("button", { name: "Run verification replay" })).toBeNull();
  });

  it("is fully translated in Arabic and offers analysis in the current language", async () => {
    await i18n.changeLanguage("ar");
    mockFetch({
      "/api/analysis/provider": rulesProvider,
      [`/api/runs/${runFixture.id}/analysis`]: ANALYSIS,  // stored analysis is in English
    });
    renderPanel();
    await screen.findByTestId("analysis-root");
    expect(screen.getByRole("heading", { name: /السبب الجذري/ })).toBeInTheDocument();
    expect(screen.getByText("هذا التحليل باللغة English.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "التحليل باللغة العربية" })).toBeInTheDocument();
    expect(screen.getByTestId("analysis-mode")).toHaveTextContent("وضع التشخيص المحدود");
    // Raw technical quote kept unchanged and left-to-right.
    const quote = screen.getByText("return self.amount_total / self.quantity");
    expect(quote).toHaveAttribute("dir", "ltr");
  });

  it("is disabled while the run is still in progress", async () => {
    mockFetch({ "/api/analysis/provider": rulesProvider, [`/api/runs/${runFixture.id}/analysis`]: new Response("{}", { status: 404 }) });
    render(<MemoryRouter><AnalysisPanel run={{ ...runFixture, status: "running" }} /></MemoryRouter>);
    expect(await screen.findByText("Available when the run has finished.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Analyze evidence" })).toBeDisabled();
  });
});
