import { expect, test, type Page } from "@playwright/test";

const DEVICES = [
  { name: "iPhone SE", width: 375, height: 667 },
  { name: "iPhone 12 Pro", width: 390, height: 844 },
  { name: "iPad", width: 768, height: 1024 },
];

const PAGES = [
  { path: "/", label: "root (SPA)" },
  { path: "/academy", label: "academy catalog" },
  { path: "/academy/fondamentaux-bitcoin", label: "academy course" },
  { path: "/verify", label: "verify public" },
  { path: "/gandalnexus", label: "landing" },
];

async function hasHorizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const el = document.documentElement;
    return el.scrollWidth - el.clientWidth;
  });
}

for (const device of DEVICES) {
  test.describe(`mobile ${device.name} (${device.width}×${device.height})`, () => {
    test.use({ viewport: { width: device.width, height: device.height } });

    for (const { path, label } of PAGES) {
      test(`${path} (${label}) pas d'overflow horizontal > 8px`, async ({ page }) => {
        await page.goto(path, { waitUntil: "domcontentloaded" });
        const overflow = await hasHorizontalOverflow(page);
        // 8px margin to tolerate custom scrollbars and CSS
        // rounding errors. Beyond that = real overflow bug.
        expect(
          overflow,
          `overflow sur ${path} @ ${device.width}px = ${overflow}px`,
        ).toBeLessThanOrEqual(8);
      });
    }
  });
}
