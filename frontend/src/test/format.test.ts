import { buildQuery } from "../api";
import { formatDuration, isToday, relativeTime, shortError, shortId } from "../lib/format";

describe("format helpers", () => {
  it("formats durations with technical units in every language", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(412)).toBe("412 ms");
    expect(formatDuration(3456)).toBe("3.46 s");
    expect(formatDuration(25_000)).toBe("25.0 s");
    expect(formatDuration(125_000)).toBe("2m 5s");
  });

  it("shortens error types and ids", () => {
    expect(shortError("odoo.exceptions.ValidationError")).toBe("ValidationError");
    expect(shortError(null)).toBeNull();
    expect(shortId("abcdef1234567890")).toBe("abcdef12");
  });

  it("computes localized relative time", () => {
    const now = Date.parse("2026-12-21T12:00:00Z");
    expect(relativeTime("2026-12-21T11:58:00Z", "en", now)).toBe("2 minutes ago");
    expect(relativeTime("2026-12-21T09:00:00Z", "en", now)).toBe("3 hours ago");
    expect(relativeTime("2026-12-21T09:00:00Z", "ar", now)).toMatch(/3/);
    expect(relativeTime("2026-12-21T09:00:00Z", "ar", now)).toMatch(/ساعات/);
    expect(relativeTime(null, "en", now)).toBeNull();
  });

  it("detects today", () => {
    expect(isToday(new Date().toISOString())).toBe(true);
    expect(isToday("2001-01-01T00:00:00Z")).toBe(false);
  });

  it("builds query strings without empty values", () => {
    expect(buildQuery({ status: "reproduced", scenario_key: "", limit: 10, offset: undefined })).toBe("?status=reproduced&limit=10");
    expect(buildQuery({})).toBe("");
  });
});
