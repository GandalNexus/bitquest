/**
 * Config i18n: Phase 2.9 foundation + extension Wolof (Phase 5.4).
 *
 * Minimal architecture without the next-intl plugin (nor router rewrite):
 *   - LOCALES: supported locales. "wo" is a skeleton: most keys fall
 *     back to FR via translate() until the messages/wo.json file is
 *     completed by a native speaker.
 *   - LOCALE_COOKIE: client-side persistence of the choice
 *   - DEFAULT_LOCALE: fr (target French-speaking audience, fallback backbone)
 *
 * See docs/I18N_WOLOF.md to contribute to the Wolof translations.
 */
export const LOCALES = ["fr", "en", "wo"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "fr";
export const LOCALE_COOKIE = "bq_locale";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

export function normalizeLocale(value: unknown): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE;
}
