import { signUpNewUser } from "./support/auth";
import { moduleListDefaultPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

// A record page never scrolls or is cut sideways; wide parts (stage bar, money table, activity
// columns) scroll inside their own card. Turkish texts are longer, so both languages are measured.
test("record pages fit 1024, 1280 and 1440 px in both languages", async ({ page }) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const hrefs: string[] = [];
  for (const tab of ["Contacts", "Deals", "Tasks", "Calls", "Quotes"]) {
    await page.goto(`${moduleListDefaultPath(org.slug, tab)}?presentation=table`);
    const link = page.locator(`tbody tr a[href*="/tab/${tab}/"]:not([href$="/edit"])`).first();
    hrefs.push((await link.getAttribute("href")) ?? "");
  }
  for (const language of ["en", "tr"]) {
    await page.request.put("/api/personal-settings/language", {
      headers: { origin: new URL(page.url()).origin },
      data: { language },
    });
    for (const href of hrefs) {
      await page.goto(href);
      const scroller = page.locator("[data-record-scroller]");
      await expect(scroller.locator("[data-detail-columns]").first()).toBeVisible();
      for (const width of [1440, 1280, 1024]) {
        await page.setViewportSize({ width, height: 900 });
        for (const part of ["[data-record-scroller]", "[data-record-frame]"])
          await expect
            .poll(
              () => page.locator(part).evaluate((node) => node.scrollWidth - node.clientWidth),
              { message: `${language} ${href} ${width} ${part}` },
            )
            .toBeLessThanOrEqual(0);
      }
    }
  }
});
