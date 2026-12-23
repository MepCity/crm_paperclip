import { signUpNewUser } from "./support/auth";
import { moduleCreatePath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

/** A1-20: no field of a create form reaches past the white card, at the usual window widths. */
test("create form fields stay inside their card at 1280, 1440 and 1920 px", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  for (const width of [1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const module of ["Leads", "Quotes"]) {
      await page.goto(moduleCreatePath(org.slug, module));
      await expect(page.locator(".record-form-card").first()).toBeVisible();
      const overflow = await page.evaluate(() =>
        [...document.querySelectorAll(".record-form-card")].flatMap((card) => {
          const edge = card.getBoundingClientRect().right;
          return [...card.querySelectorAll("[data-form-field] input, [data-form-field] button")]
            .filter((el) => {
              const box = el.getBoundingClientRect();
              return box.width > 0 && box.right > edge + 0.5;
            })
            .map((el) => el.id || el.getAttribute("aria-label") || el.tagName);
        }),
      );
      expect(overflow, `${module} at ${width}px`).toEqual([]);
    }
  }
});
