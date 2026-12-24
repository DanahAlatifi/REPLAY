// Typed client for the REPLAY FastAPI backend.

export type RunStatus =
  | "queued"
  | "running"
  | "reproduced"
  | "not_reproduced"
  | "passed"
  | "unexpected_error"
  | "infra_error";

export const ACTIVE_STATUSES: RunStatus[] = ["queued", "running"];

export interface ParamSpec {
  name: string;
  type: "int" | "str" | "choice" | "bool";
  default: string | number | boolean;
  label: string;
  help: string;
  min: number | null;
  max: number | null;
  choices: string[] | null;
  pattern: string | null;
}

export interface Scenario {
  key: string;
  title: string;
  category: string;
  severity: "low" | "medium" | "high" | "critical";
  summary: string;
  description: string;
  expected_error: string | null;
  expected_message: string | null;
  params: ParamSpec[];
  tags: string[];
  target: string;
  source?: "builtin" | "custom";
  /** Registered operation behind a custom scenario (set by lib/scenarios.ts). */
  operation?: string;
}

export interface RunSummary {
  id: string;
  scenario_key: string;
  scenario_title: string | null;
  scenario_source?: "builtin" | "custom" | null;
  status: RunStatus;
  params: Record<string, unknown>;
  replay_of: string | null;
  expected_error: string | null;
  error_type: string | null;
  verdict_reason: string | null;
  odoo_version: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
}

export interface RunDetail extends RunSummary {
  target_url: string | null;
  target_db: string | null;
  error_message: string | null;
  traceback: string | null;
  result: Record<string, unknown> | null;
  server_evidence: Record<string, unknown> | null;
}

export interface RunPage {
  items: RunSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface RunLog {
  id: number;
  ts: string;
  level: string;
  source: string;
  message: string;
}

export interface TargetStatus {
  reachable: boolean;
  url: string;
  database: string;
  server_version: string | null;
  authenticated: boolean;
  addon_state: string | null;
  addon_version: string | null;
  latency_ms: number | null;
  error: string | null;
}

export type ServiceStatus = "up" | "down" | "degraded";

export interface ServiceHealth {
  key: "api" | "database" | "odoo";
  status: ServiceStatus;
  version: string | null;
  latency_ms: number | null;
  detail: string | null;
  error: string | null;
  engine?: string | null;
  addon_state?: string | null;
  url?: string;
}

export interface EnvironmentHealth {
  checked_at: string;
  services: ServiceHealth[];
}

export interface Stats {
  total_runs: number;
  by_status: Record<RunStatus, number>;
  by_scenario: Record<string, number>;
  reproduction_rate: number | null;
  avg_duration_ms: number | null;
  last_run_at: string | null;
  scenario_count: number;
}

export interface Operation {
  key: string;
  group: string;
  title: string;
  description: string;
  params: ParamSpec[];
  outcomes: string[];
  default_outcome: string;
  handler: string;
}

export interface CustomScenarioInput {
  name: string;
  description: string;
  purpose: string;
  category: string;
  severity: Scenario["severity"];
  operation: string;
  config: Record<string, string | number | boolean>;
  expected_outcome: string;
  expected_message: string;
}

export interface CustomScenario extends CustomScenarioInput {
  id: string;
  key: string;
  expected_message: string;
  created_at: string;
  updated_at: string;
  run_count: number;
  last_run: { id: string; status: RunStatus; created_at: string } | null;
  plan: { handler: string; inputs: Record<string, unknown>; expect: string };
}

/** GET /api/runs/{id}/report?format=json: everything recorded about one run, in one document. */
export interface Report {
  run: { id: string; status: RunStatus; verdict_reason: string | null; replay_of: string | null; started_at: string | null; finished_at: string | null; duration_ms: number | null };
  scenario: Partial<Scenario> & { key: string };
  parameters: Record<string, unknown>;
  environment: { odoo_version: string | null; url: string | null; database: string | null; addon: string };
  expectation: { error_type: string | null; message_contains: string | null };
  observed: { error_type: string | null; message: string | null; traceback: string | null; result: Record<string, unknown> | null };
  server_evidence: Record<string, unknown> | null;
  timeline: { ts: string; level: string; source: string; message: string }[];
  reproduce: { api: { method: string; path: string; body: unknown }; odoo_shell: string };
  verification?: Verification;
  analysis?: Pick<Analysis, "mode" | "provider" | "model" | "lang" | "created_at" | "root_cause" | "suggested_fixes" | "verification_steps" | "confidence">;
}

export type FieldError = { field: string; code: string; params: Record<string, unknown> };
export type ClaimStatus = "confirmed" | "hypothesis" | "unknown";

export interface Verification {
  state: "unverified" | "still_failing" | "verified" | "inconclusive" | "in_progress" | "pending" | "not_applicable";
  run_id: string | null;
  at: string | null;
  run_status?: RunStatus;
}

export interface Analysis {
  id: number;
  run_id: string;
  created_at: string;
  lang: "en" | "ar";
  mode: "ai" | "rules";
  provider: string | null;
  model: string | null;
  fallback_reason: string | null;
  run_status: RunStatus;
  incident_summary: string;
  root_cause: { statement: string; status: ClaimStatus; explanation: string };
  evidence: { label: string; detail: string; source: string; quote: string | null; status: ClaimStatus; quote_verified?: boolean }[];
  suggested_fixes: { title: string; detail: string; status: string; applied: boolean }[];
  attention: { target: string; kind: string; reason: string; status: ClaimStatus }[];
  verification_steps: string[];
  confidence: { level: "high" | "medium" | "low"; rationale: string };
  limitations: string[];
  guardrail_notes?: string[];
  resolved: boolean;
  verification: Verification;
}

export interface ProviderInfo {
  mode: "ai" | "rules";
  configured: boolean;
  provider: string | null;
  model: string | null;
  requested_provider: string;
  problem: string | null;
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public fieldErrors: FieldError[] = []) {
    super(message);
  }
}

const BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, "") ?? "";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    });
  } catch {
    // status 0 = network failure; the UI shows a translated message for it (see lib/text.ts).
    throw new ApiError(0, "Backend unreachable");
  }
  if (!response.ok) {
    let detail = response.statusText;
    let fieldErrors: FieldError[] = [];
    try {
      const body = await response.json();
      if (Array.isArray(body.detail) && body.detail.every((e: FieldError) => e && typeof e.code === "string")) {
        fieldErrors = body.detail;  // structured, translatable validation errors
        detail = fieldErrors.map((e) => `${e.field}: ${e.code}`).join("; ");
      } else {
        detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
      }
    } catch {
      /* keep statusText */
    }
    throw new ApiError(response.status, detail || `HTTP ${response.status}`, fieldErrors);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  });
  const s = q.toString();
  return s ? `?${s}` : "";
}

export const api = {
  health: () => request<{ status: string; version: string; database: string }>("/api/health"),
  target: () => request<TargetStatus>("/api/target"),
  environment: () => request<EnvironmentHealth>("/api/environment"),
  stats: () => request<Stats>("/api/stats"),
  scenarios: () => request<Scenario[]>("/api/scenarios"),
  scenario: (key: string) => request<Scenario>(`/api/scenarios/${encodeURIComponent(key)}`),
  runs: (filters: { status?: string; scenario_key?: string; limit?: number; offset?: number } = {}) =>
    request<RunPage>(`/api/runs${buildQuery(filters)}`),
  run: (id: string) => request<RunDetail>(`/api/runs/${id}`),
  logs: (id: string, afterId = 0) => request<RunLog[]>(`/api/runs/${id}/logs${buildQuery({ after_id: afterId || undefined })}`),
  createRun: (scenario_key: string, params: Record<string, unknown>) =>
    request<RunDetail>("/api/runs", { method: "POST", body: JSON.stringify({ scenario_key, params }) }),
  replay: (id: string) => request<RunDetail>(`/api/runs/${id}/replay`, { method: "POST" }),
  deleteRun: (id: string) => request<void>(`/api/runs/${id}`, { method: "DELETE" }),
  report: (id: string) => request<Report>(`/api/runs/${id}/report?format=json`),
  reportUrl: (id: string, format: "json" | "markdown") => `${BASE}/api/runs/${id}/report?format=${format}`,
  operations: () => request<Operation[]>("/api/operations"),
  customScenarios: () => request<CustomScenario[]>("/api/custom-scenarios"),
  customScenario: (id: string) => request<CustomScenario>(`/api/custom-scenarios/${id}`),
  createCustomScenario: (data: CustomScenarioInput) =>
    request<CustomScenario>("/api/custom-scenarios", { method: "POST", body: JSON.stringify(data) }),
  updateCustomScenario: (id: string, data: CustomScenarioInput) =>
    request<CustomScenario>(`/api/custom-scenarios/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteCustomScenario: (id: string) => request<void>(`/api/custom-scenarios/${id}`, { method: "DELETE" }),
  analysisProvider: () => request<ProviderInfo>("/api/analysis/provider"),
  analysis: (id: string, lang: string) => request<Analysis>(`/api/runs/${id}/analysis?lang=${lang}`),
  analyze: (id: string, lang: string) =>
    request<Analysis>(`/api/runs/${id}/analysis`, { method: "POST", body: JSON.stringify({ lang }) }),
  verification: (id: string) => request<Verification>(`/api/runs/${id}/verification`),
};
