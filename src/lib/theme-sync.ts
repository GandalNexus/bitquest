/**
 * Theme synchronization between BitQuest and BitLab via the query
 * param `?theme=dark|light`.
 *
 * The two apps run on different origins (localhost:3000 vs 3001 in
 * dev, distinct domains in prod), so their localStorage is isolated.
 * To avoid the "wrong theme flash" effect when the user navigates
 * between the two, we propagate the current state in the URL.
 */
"use client";

import { useTheme } from "next-themes";

export type ThemeHint = "dark" | "light";

/**
 * Hook: returns a `withTheme(url)` function that appends the current
 * `?theme=` to a cross-origin URL. Falls back to `"dark"` until
 * next-themes has resolved (SSR pre-hydration).
 */
export function useAppendTheme(): (url: string) => string {
  const { resolvedTheme } = useTheme();
  const theme: ThemeHint = resolvedTheme === "light" ? "light" : "dark";
  return (url: string) => appendThemeToUrl(url, theme);
}

/**
 * ⚠️ `new URL(absolute)` is called without a base to produce output
 * identical on SSR/client (avoids a hydration mismatch: `new URL`
 * normalizes `http://host:3000` into `http://host:3000/`, the string
 * fallback does not).
 */
export function appendThemeToUrl(url: string, theme: ThemeHint): string {
  try {
    const u = new URL(url);
    u.searchParams.set("theme", theme);
    return u.toString();
  } catch {
    const sep = url.includes("?") ? "&" : "?";
    return `${url}${sep}theme=${theme}`;
  }
}

export function readThemeFromQuery(search: string): ThemeHint | null {
  try {
    const params = new URLSearchParams(search);
    const v = params.get("theme");
    return v === "dark" || v === "light" ? v : null;
  } catch {
    return null;
  }
}

/**
 * Removes the `theme` param from the displayed URL (no navigation)
 * after applying it. Avoids visual pollution and URL shares that
 * would freeze the theme.
 */
export function stripThemeFromUrl(): void {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("theme")) return;
    url.searchParams.delete("theme");
    const qs = url.searchParams.toString();
    const newUrl = url.pathname + (qs ? `?${qs}` : "") + url.hash;
    window.history.replaceState(window.history.state, "", newUrl);
  } catch {
    // ignore
  }
}
