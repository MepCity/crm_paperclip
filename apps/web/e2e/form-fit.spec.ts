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
          const scrollport = card.querySelector(".line-items--editor .line-items__scroll");
          const frame = scrollport?.getBoundingClientRect();
          const clippedFrame = frame && frame.right > edge + 0.5 ? ["Order line table"] : [];
          const clippedControls = [
            ...card.querySelectorAll(
              "[data-form-field] input, [data-form-field] button, [data-form-field] textarea",
            ),
          ]
            .filter((el) => {
              const inTable = frame && scrollport?.contains(el);
              // The measured order columns scroll inside the card. Each control must fit when revealed.
              // Row actions are in the first column and must fit before any horizontal scrolling.
              if (
                inTable &&
                !el.matches(".line-items__row-menu") &&
                el.getBoundingClientRect().width > 0
              ) {
                el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
              }
              const box = el.getBoundingClientRect();
              return (
                box.width > 0 &&
                (box.right > edge + 0.5 ||
                  (inTable && (box.left < frame.left - 0.5 || box.right > frame.right + 0.5)))
              );
            })
            .map((el) => el.id || el.getAttribute("aria-label") || el.tagName);
          return [...clippedFrame, ...clippedControls];
        }),
      );
      expect(overflow, `${module} at ${width}px`).toEqual([]);
      if (module === "Quotes") {
        const rowActions = page.getByRole("button", { name: "Actions for row 1", exact: true });
        await rowActions.focus();
        await rowActions.press("Enter");
        await expect(page.getByRole("menuitem", { name: "Delete row 1" })).toBeEnabled();
        await page.keyboard.press("Escape");
        await expect(rowActions).toBeFocused();
      }
    }
  }
});
