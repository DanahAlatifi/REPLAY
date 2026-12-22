import { createElement } from "react";

import type { RunStatus } from "../api";
import { intlLocale } from "../i18n";

export const STATUS_ORDER: RunStatus[] = [
  "reproduced",
  "passed",
  "not_reproduced",
  "unexpected_error",
  "infra_error",
  "running",
  "queued",
];

// Durations keep technical units (ms / s) in both languages, like the logs they accompany.
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

/** Duration with its unit, isolated left-to-right so RTL text never reorders "4.30 s". */
export function Dur({ ms }: { ms: number | null | undefined }) {
  return createElement("span", { className: "mono ltr nowrap" }, formatDuration(ms));
}

export function formatDate(iso: string | null | undefined, lang = "en"): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(intlLocale(lang), {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  });
}

export function formatTime(iso: string, lang = "en"): string {
  return new Date(iso).toLocaleTimeString(intlLocale(lang), { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function formatShortTime(iso: string, lang = "en"): string {
  return new Date(iso).toLocaleTimeString(intlLocale(lang), { hour12: false, hour: "2-digit", minute: "2-digit" });
}

export function isToday(iso: string, now = new Date()): boolean {
  const d = new Date(iso);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

/** "3 minutes ago" / "قبل 3 دقائق" via Intl.RelativeTimeFormat; null when there is no timestamp. */
export function relativeTime(iso: string | null | undefined, lang = "en", now = Date.now()): string | null {
  if (!iso) return null;
  const diff = Math.round((new Date(iso).getTime() - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(intlLocale(lang), { numeric: "auto" });
  const abs = Math.abs(diff);
  if (abs < 10) return rtf.format(0, "second");
  if (abs < 60) return rtf.format(diff, "second");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  return rtf.format(Math.round(diff / 86400), "day");
}

export function shortError(type: string | null | undefined): string | null {
  if (!type) return null;
  return type.split(".").pop() ?? type;
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}

export function firstToken(value: string | null | undefined): string {
  return value ? value.split(" ")[0] : "—";
}
