import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { Severity, StatusBadge } from "../components/StatusBadge";
import i18n, { STORAGE_KEY, storedLanguage } from "../i18n";
import ar from "../i18n/ar";
import en from "../i18n/en";

type Tree = { [k: string]: string | Tree };
const PLURAL = /_(zero|one|two|few|many|other)$/;

function keys(tree: Tree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === "string" ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`),
  );
}

// Every scenario the backend allowlists (backend/app/scenarios.py).
const BACKEND_SCENARIOS = [
  "baseline_healthcheck", "validation_error", "unique_constraint", "access_error", "missing_record",
  "user_error", "zero_division", "key_error", "slow_operation",
];

describe("translations", () => {
  it("Arabic covers every English key", () => {
    const arKeys = new Set(keys(ar as unknown as Tree));
    const missing = keys(en as unknown as Tree).filter((k) => !arKeys.has(k));
    expect(missing).toEqual([]);
  });

  it("Arabic has no stray keys beyond plural forms", () => {
    const enKeys = new Set(keys(en as unknown as Tree).map((k) => k.replace(PLURAL, "")));
    const stray = keys(ar as unknown as Tree).filter((k) => !enKeys.has(k.replace(PLURAL, "")));
    expect(stray).toEqual([]);
  });

  it("no Arabic value is empty or left in English for UI labels", () => {
    const values = keys(ar as unknown as Tree).map((k) => k.split(".").reduce<unknown>((o, p) => (o as Tree)[p], ar) as string);
    expect(values.every((v) => v.trim().length > 0)).toBe(true);
    expect((ar.nav.overview as string)).not.toBe(en.nav.overview);
  });

  it("explains every backend scenario in both languages", () => {
    for (const key of BACKEND_SCENARIOS) {
      for (const lang of [en, ar]) {
        const s = (lang.scen as unknown as Record<string, Record<string, string>>)[key];
        expect(s, key).toBeTruthy();
        expect(s.title && s.summary && s.simulates && s.expected, key).toBeTruthy();
      }
    }
  });

  it("uses Arabic plural forms", async () => {
    await i18n.changeLanguage("ar");
    expect(i18n.t("common.runsCount", { count: 2 })).toBe("عمليتا تشغيل");
    expect(i18n.t("common.runsCount", { count: 5 })).toBe("5 عمليات تشغيل");
    expect(i18n.t("common.runsCount", { count: 11 })).toBe("11 عملية تشغيل");
  });
});

describe("language switching", () => {
  it("switches to Arabic RTL, persists, and back to English LTR", async () => {
    render(<><LanguageSwitcher /><StatusBadge status="reproduced" /><Severity level="high" /></>);
    expect(document.documentElement.dir).toBe("ltr");
    expect(screen.getByText("Reproduced")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "العربية" }));
    expect(document.documentElement.dir).toBe("rtl");
    expect(document.documentElement.lang).toBe("ar");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("ar");
    expect(storedLanguage()).toBe("ar");
    expect(await screen.findByText("أُعيد إنتاجه")).toBeInTheDocument();
    expect(screen.getByText("عالية")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "العربية" })).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(screen.getByRole("button", { name: "English" }));
    expect(document.documentElement.dir).toBe("ltr");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("en");
    expect(await screen.findByText("Reproduced")).toBeInTheDocument();
  });

  it("restores the stored language and ignores invalid values", () => {
    window.localStorage.setItem(STORAGE_KEY, "ar");
    expect(storedLanguage()).toBe("ar");
    window.localStorage.setItem(STORAGE_KEY, "fr");
    expect(storedLanguage()).toBe("en");
  });
});
