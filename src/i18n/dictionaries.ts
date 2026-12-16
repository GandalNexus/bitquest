import fr from "./messages/fr.json";
import en from "./messages/en.json";
import wo from "./messages/wo.json";
import { DEFAULT_LOCALE, type Locale } from "./config";

/**
 * Static dictionaries: O(1) resolution on both client and server,
 * no fetch, no async. Files are bundled together; code-splitting can
 * come later if the dictionaries grow past ~50 KB each.
 *
 * `wo.json` is intentionally incomplete (skeleton to be filled by a
 * native-speaker contributor); missing keys fall back to FR via
 * `translate()`. See docs/I18N_WOLOF.md.
 */
const DICTIONARIES: Record<Locale, Record<string, string>> = { fr, en, wo };

/** Dictionary for a locale. */
export function dictionary(locale: Locale): Record<string, string> {
  return DICTIONARIES[locale] ?? DICTIONARIES[DEFAULT_LOCALE];
}

/**
 * Translate a key with fallback to the default locale, then to the
 * key itself. An empty "" value in a dictionary is treated as missing
 * too, so a native speaker can push a partial file with empty keys
 * without touching the key list.
 */
export function translate(locale: Locale, key: string): string {
  const d = DICTIONARIES[locale] ?? DICTIONARIES[DEFAULT_LOCALE];
  const localized = d[key];
  if (localized && localized.length > 0) return localized;
  return DICTIONARIES[DEFAULT_LOCALE][key] ?? key;
}
