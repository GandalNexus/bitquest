import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * A11y audit of public pages: Phase 5.3.
 *
 * We scan with axe-core (WCAG 2.1 AA rules by default) and fail
 * if any `serious` or `critical` violations remain. `minor` and
 * `moderate` violations are reported but not blocking.
 *
 * Note: these tests require a full browser. In the minimal dev
 * container, Chromium does not start (missing libglib). They pass
 * in CI with `playwright install --with-deps chromium`.
 */

const PAGES_TO_AUDIT: { path: string; name: string }[] = [
  { path: "/", name: "root (SPA / AuthScreen)" },
  { path: "/academy", name: "Academy catalogue" },
  { path: "/dashboard", name: "Dashboard" },
];

for (const { path, name } of PAGES_TO_AUDIT) {
  test(`${name} — pas de violation WCAG serious/critical`, async ({ page }) => {
    await page.goto(path);
    // Allow time for client hydration
    await page.waitForLoadState("networkidle").catch(() => {});

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();

    const blocking = results.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical",
    );

    if (blocking.length > 0) {
      const summary = blocking
        .map((v) => `  [${v.impact}] ${v.id}: ${v.help}\n    nodes: ${v.nodes.length}`)
        .join("\n");
      console.error(`${blocking.length} violations bloquantes:\n${summary}`);
    }

    expect(blocking).toEqual([]);
  });
}
