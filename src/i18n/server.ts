import { cookies } from "next/headers";
import { DEFAULT_LOCALE, LOCALE_COOKIE, type Locale, normalizeLocale } from "./config";

/**
 * Read the locale inside a Server Component. We read the `bq_locale`
 * cookie via next/headers.cookies(). Falls back to DEFAULT_LOCALE.
 */
export async function getServerLocale(): Promise<Locale> {
  const store = await cookies();
  return normalizeLocale(store.get(LOCALE_COOKIE)?.value);
}
