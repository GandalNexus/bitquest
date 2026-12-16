"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { DEFAULT_LOCALE, LOCALE_COOKIE, type Locale, normalizeLocale } from "./config";
import { translate } from "./dictionaries";

/* ============================================================
 * Client-side i18n provider: persistence via a readable cookie.
 *
 * - useT() returns a stable `t(key)` function (no re-creation) to
 *   avoid needless re-renders.
 * - setLocale() writes the cookie AND updates local state.
 * - Hydration: the initial locale comes from the server via
 *   `initial`; otherwise we try to read the cookie client-side.
 * ============================================================ */

interface LocaleContextValue {
  locale: Locale;
  t: (key: string, vars?: Record<string, string | number>) => string;
  setLocale: (locale: Locale) => void;
}

/**
 * Replaces `{var}` placeholders with their values. Simple and safe
 * (no eval). When `vars` is missing, returns the template unchanged.
 */
function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, key) => {
    const v = vars[key];
    return v === undefined ? `{${key}}` : String(v);
  });
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

function readLocaleCookie(): Locale {
  if (typeof document === "undefined") return DEFAULT_LOCALE;
  const prefix = `${LOCALE_COOKIE}=`;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return normalizeLocale(decodeURIComponent(trimmed.slice(prefix.length)));
    }
  }
  return DEFAULT_LOCALE;
}

export function LocaleProvider({
  children,
  initial,
}: {
  children: ReactNode;
  initial?: Locale;
}) {
  // Single resolution of the initial locale: either the value provided by
  // the parent Server Component (nominal case), a cookie read on the
  // client side, or DEFAULT_LOCALE. No useEffect: avoids cascading
  // re-renders and the flash of content in the wrong language.
  const [locale, setLocaleState] = useState<Locale>(() => {
    if (initial) return initial;
    if (typeof document !== "undefined") return readLocaleCookie();
    return DEFAULT_LOCALE;
  });

  const setLocale = (next: Locale) => {
    setLocaleState(next);
    if (typeof document !== "undefined") {
      // 1 year, SameSite=Lax, not HttpOnly (readable from JS)
      const maxAge = 60 * 60 * 24 * 365;
      document.cookie = `${LOCALE_COOKIE}=${encodeURIComponent(
        next,
      )}; Max-Age=${maxAge}; Path=/; SameSite=Lax`;
    }
  };

  const t = (key: string, vars?: Record<string, string | number>) =>
    interpolate(translate(locale, key), vars);

  return (
    <LocaleContext.Provider value={{ locale, t, setLocale }}>{children}</LocaleContext.Provider>
  );
}

export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  if (!ctx) {
    // Useful fallback: components rendered outside the provider get the default locale
    return {
      locale: DEFAULT_LOCALE,
      t: (key, vars) => interpolate(translate(DEFAULT_LOCALE, key), vars),
      setLocale: () => {},
    };
  }
  return ctx;
}

/** Hook ergonomique : `const t = useT(); t("dashboard.greeting", { name: "Alice" })`. */
export function useT(): (key: string, vars?: Record<string, string | number>) => string {
  return useLocale().t;
}
