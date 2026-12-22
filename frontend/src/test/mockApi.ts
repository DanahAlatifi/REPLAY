import { vi } from "vitest";

import type { RunDetail, RunLog, Scenario } from "../api";

type Handler = (url: string, init?: RequestInit) => unknown;

/** Route fetch() calls by URL prefix; returns the vi.fn so tests can assert on calls. */
export function mockFetch(routes: Record<string, Handler | unknown>) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const key = Object.keys(routes)
      .sort((a, b) => b.length - a.length)
      .find((prefix) => url.startsWith(prefix));
    if (!key) return new Response(JSON.stringify({ detail: `no mock for ${url}` }), { status: 404 });
    const route = routes[key];
    const body = typeof route === "function" ? (route as Handler)(url, init) : route;
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

export const scenarioFixture: Scenario = {
  key: "validation_error",
  title: "Constraint validation failure",
  category: "Data integrity",
  severity: "medium",
  summary: "Negative quantity trips a constraint.",
  description: "Reproduces a validation incident.",
  expected_error: "ValidationError",
  expected_message: "Quantity must be zero or positive",
  params: [
    { name: "quantity", type: "int", default: -5, label: "Quantity", help: "Negative value", min: -1000, max: -1, choices: null, pattern: null },
  ],
  tags: [],
  target: "odoo-17",
};

export const runFixture: RunDetail = {
  id: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
  scenario_key: "zero_division",
  scenario_title: "Unhandled server exception",
  status: "reproduced",
  params: {},
  replay_of: null,
  expected_error: "ZeroDivisionError",
  error_type: "builtins.ZeroDivisionError",
  verdict_reason: "Observed expected builtins.ZeroDivisionError.",
  odoo_version: "17.0",
  created_at: "2026-12-21T10:00:00Z",
  started_at: "2026-12-21T10:00:00Z",
  finished_at: "2026-12-21T10:00:01Z",
  duration_ms: 412,
  target_url: "http://odoo:8069",
  target_db: "replay_lab",
  error_message: "float division by zero",
  traceback: "Traceback (most recent call last):\n  File \"replay_record.py\", line 52\nZeroDivisionError: float division by zero",
  result: null,
  server_evidence: { status: "failed", exception_type: "builtins.ZeroDivisionError", server_traceback: "server tb", duration_ms: 9, create_date: "2026-12-21 10:00:01" },
};

export const logsFixture: RunLog[] = [
  { id: 1, ts: "2026-12-21T10:00:00Z", level: "INFO", source: "api", message: "Run queued" },
  { id: 2, ts: "2026-12-21T10:00:01Z", level: "ERROR", source: "odoo", message: "Target raised builtins.ZeroDivisionError: float division by zero" },
];

export const statsFixture = {
  total_runs: 12,
  by_status: { queued: 0, running: 0, reproduced: 8, not_reproduced: 1, passed: 2, unexpected_error: 0, infra_error: 1 },
  by_scenario: { zero_division: 6, validation_error: 6 },
  reproduction_rate: 0.8889,
  avg_duration_ms: 640,
  last_run_at: "2026-12-21T10:00:00Z",
  scenario_count: 9,
};

type Svc = Record<string, unknown>;
export function envFixture(over: { api?: Svc; database?: Svc; odoo?: Svc } = {}) {
  return {
    checked_at: "2026-12-21T10:00:00Z",
    services: [
      { key: "api", status: "up", version: "1.0.0", latency_ms: 0, detail: null, error: null, ...over.api },
      { key: "database", status: "up", engine: "postgresql", version: "15.8", latency_ms: 1, detail: "replay", error: null, ...over.database },
      { key: "odoo", status: "up", version: "17.0", latency_ms: 40, detail: "replay_lab", addon_state: "installed", url: "http://odoo:8069", error: null, ...over.odoo },
    ],
  };
}
