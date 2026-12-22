import { ApiError, api } from "../api";
import { mockFetch } from "./mockApi";

describe("api client", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("posts a run with JSON body", async () => {
    const fetch = mockFetch({ "/api/runs": (_u: string, init?: RequestInit) => ({ id: "x", echo: JSON.parse(String(init?.body)) }) });
    const run = (await api.createRun("zero_division", {})) as unknown as { echo: unknown };
    expect(fetch).toHaveBeenCalledWith("/api/runs", expect.objectContaining({ method: "POST" }));
    expect(run.echo).toEqual({ scenario_key: "zero_division", params: {} });
  });

  it("surfaces backend validation detail", async () => {
    mockFetch({ "/api/runs": new Response(JSON.stringify({ detail: "Scenario 'x' is not allowlisted" }), { status: 422 }) });
    await expect(api.createRun("x", {})).rejects.toMatchObject({ status: 422, message: "Scenario 'x' is not allowlisted" });
  });

  it("reports an unreachable backend", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const err = await api.health().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(0);
  });

  it("builds report URLs", () => {
    expect(api.reportUrl("abc", "markdown")).toBe("/api/runs/abc/report?format=markdown");
  });
});
