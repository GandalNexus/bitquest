import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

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
