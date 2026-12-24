import type { RunStatus, RunSummary, Verification } from "../api";

/**
 * An investigation is a run plus every replay started from it (the `replay_of` links the backend
 * already stores). Nothing extra is saved: the grouping is worked out from the run list.
 */
export interface Investigation {
  root: RunSummary;
  /** Oldest first, root included. */
  runs: RunSummary[];
  latest: RunSummary;
  state: Verification["state"];
}

const ACTIVE: RunStatus[] = ["queued", "running"];

/** Same rule as `verification()` in backend/app/analysis/service.py; the run page shows the backend's own answer. */
export function verificationState(root: RunSummary, replays: RunSummary[]): Verification["state"] {
  if (root.status === "passed") return "not_applicable";
  if (ACTIVE.includes(root.status)) return "pending";
  const finished = replays.filter((r) => !ACTIVE.includes(r.status));
  if (!finished.length) return replays.length ? "in_progress" : "unverified";
  const latest = finished[finished.length - 1];
  if (root.status === "unexpected_error") {
    if (latest.status === (root.expected_error ? "reproduced" : "passed")) return "verified";
    return latest.status === "unexpected_error" && latest.error_type === root.error_type ? "still_failing" : "inconclusive";
  }
  if (latest.status === "not_reproduced") return "verified";
  return latest.status === "reproduced" ? "still_failing" : "inconclusive";
}

/** Group runs into investigations, most recently active first. */
export function groupRuns(runs: RunSummary[]): Investigation[] {
  const byId = new Map(runs.map((r) => [r.id, r]));
  const rootOf = (run: RunSummary) => {
    const seen = new Set<string>();
    let current = run;
    while (current.replay_of && byId.has(current.replay_of) && !seen.has(current.id)) {
      seen.add(current.id);
      current = byId.get(current.replay_of)!;
    }
    return current;
  };
  const groups = new Map<string, RunSummary[]>();
  runs.forEach((r) => {
    const id = rootOf(r).id;
    groups.set(id, [...(groups.get(id) ?? []), r]);
  });
  const time = (r: RunSummary) => new Date(r.created_at).getTime();
  return [...groups.entries()]
    .map(([id, items]) => {
      const sorted = [...items].sort((a, b) => time(a) - time(b));
      const root = byId.get(id)!;
      return { root, runs: sorted, latest: sorted[sorted.length - 1], state: verificationState(root, sorted.filter((r) => r.id !== id)) };
    })
    .sort((a, b) => time(b.latest) - time(a.latest));
}

/**
 * What belongs on Home: failures somebody replayed, or that ended in an unexpected error.
 * A single run that reproduced as expected is routine and stays in the run list.
 */
export function isInvestigation(i: Investigation): boolean {
  if (i.state === "not_applicable") return false;
  return i.runs.length > 1 || i.root.status === "unexpected_error";
}
