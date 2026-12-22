import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import ar from "./ar";
import en from "./en";

export const LANGUAGES = ["en", "ar"] as const;
export type Language = (typeof LANGUAGES)[number];
export const STORAGE_KEY = "replay.language";

export function storedLanguage(): Language {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (value === "en" || value === "ar") return value;
  } catch {
    /* storage unavailable (private mode, sandbox) */
  }
  return "en";
}

export function isRtl(lang: string): boolean {
  return lang.startsWith("ar");
}

/** Apply lang/dir to <html> so CSS logical properties, fonts and screen readers follow the language. */
export function applyDocumentLanguage(lang: string): void {
  const root = document.documentElement;
  root.lang = lang;
  root.dir = isRtl(lang) ? "rtl" : "ltr";
}

i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ar: { translation: ar } },
  lng: storedLanguage(),
  fallbackLng: "en",
  interpolation: { escapeValue: false },
  returnNull: false,
});

applyDocumentLanguage(i18n.language);
i18n.on("languageChanged", (lang) => {
  applyDocumentLanguage(lang);
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* ignore */
  }
});

/** Locale used for dates and numbers. Arabic keeps Latin digits: run IDs, durations and logs stay consistent. */
export function intlLocale(lang: string): string {
  return isRtl(lang) ? "ar-u-nu-latn" : "en-GB";
}

export default i18n;
