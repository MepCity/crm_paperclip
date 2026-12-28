import { openGallery } from "./support/gallery";
import { expect, test } from "./support/test";

test.use({ viewport: { width: 1485, height: 812 }, reducedMotion: "no-preference" });

test("the dialog slides from the top and stops blocking input when it closes", async ({ page }) => {
  await openGallery(page);
  const opener = page.getByRole("button", { name: "Open Dialog", exact: true });
  await opener.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    document.addEventListener("animationstart", (event) => {
      const target = event.target as HTMLElement;
      target.dataset.startedAnimation = event.animationName;
      // The closing panel is gone within a moment, so what it did is kept on the page.
      if (target.matches(".crm-dialog-content > div[data-exiting]"))
        document.body.dataset.exitAnimation = event.animationName;
    });
  });

  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Confirmation", exact: true });
  const panel = page.locator(".crm-dialog-content > div").filter({ has: dialog });
  const backdrop = page.locator(".crm-dialog-backdrop");
  await expect(panel).toHaveAttribute("data-started-animation", "dialog-slide");
  await expect(backdrop).toHaveAttribute("data-started-animation", "dialog-backdrop-fade");
  await expect.poll(async () => (await panel.boundingBox())?.y).toBe(0);
  const box = await panel.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 0) / 2).toBeCloseTo(1485 / 2, 0);
  await expect(panel).toHaveCSS("border-top-left-radius", "0px");
  await expect(panel).toHaveCSS("border-top-right-radius", "0px");

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(page.locator("body")).toHaveAttribute("data-exit-animation", "dialog-slide-out");
  await expect(page.locator(".crm-dialog-content > div[data-exiting]")).toHaveCount(0);
});

test("menus reveal their height and selection lists open without an animation", async ({
  page,
}) => {
  await openGallery(page);
  await page.evaluate(() => {
    // Read as soon as the menu is in the page: on a slow machine the short motion is already
    // over when its start event arrives.
    new MutationObserver(() => {
      const box = document.querySelector('[role="menu"]')?.parentElement;
      if (!box || box.dataset.openDuration) return;
      const { animationName, animationDuration } = getComputedStyle(box);
      if (animationName === "menu-open") box.dataset.openDuration = animationDuration;
    }).observe(document.body, { childList: true, subtree: true, attributes: true });
  });
  await page.getByRole("button", { name: "Options", exact: true }).click();
  const menu = page.getByRole("menu");
  await expect(menu.locator("..")).toHaveAttribute("data-open-duration", "0.1s");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  await page.getByRole("button", { name: /Select a fruit/ }).click();
  const options = page.getByRole("listbox");
  await expect(options).toBeVisible();
  await expect(options.locator("..")).toHaveCSS("animation-name", "none");
});

test("the shared controls animate after interaction and respect both motion settings", async ({
  page,
}) => {
  await openGallery(page);
  const field = page.getByRole("textbox", { name: "Default Text Field" });
  const frame = field.locator("..");
  await field.focus();
  await expect(frame).toHaveCSS("transition-duration", "0.3s, 0.3s");
  await expect(frame).toHaveCSS("transition-timing-function", "ease-out, ease-out");
  await expect(frame).not.toHaveCSS("box-shadow", "none");

  const tick = page.locator('[aria-labelledby="demo-checkbox"] .crm-checkbox-tick').first();
  await page
    .locator('[aria-labelledby="demo-checkbox"]')
    .getByRole("checkbox", { name: "Empty" })
    .press("Space");
  await expect(tick).toHaveCSS("transition-duration", "0.1s, 0.1s");
  await expect(tick).toHaveCSS("opacity", "1");

  const slider = page.locator('[aria-labelledby="demo-switch"] .crm-switch-slider').first();
  await page.getByRole("switch", { name: "Off", exact: true }).press("Space");
  await expect(slider).toHaveCSS("transition-duration", "0.2s");
  await expect(slider).not.toHaveCSS("transform", "none");

  const tabs = page.getByRole("tablist", { name: "Record views", exact: true });
  await expect(tabs).not.toHaveAttribute("data-pill-sliding", "");
  // The slide is over within a moment, so that it happened is kept on the page.
  await tabs.evaluate((list) => {
    new MutationObserver(() => {
      if (list.hasAttribute("data-pill-sliding")) document.body.dataset.pillSlid = "";
    }).observe(list, { attributeFilter: ["data-pill-sliding"] });
  });
  await tabs.getByRole("tab", { name: "Timeline" }).click();
  await expect(tabs.getByRole("tab", { name: "Timeline" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator("body")).toHaveAttribute("data-pill-slid", "");
  await expect(tabs).not.toHaveAttribute("data-pill-sliding", "");

  const tooltipTrigger = page.getByRole("button", { name: "Account owner", exact: true });
  await tooltipTrigger.hover();
  const tooltip = page.getByRole("tooltip", { name: "The person who owns this record" });
  await expect(tooltip).toHaveCSS("animation-duration", "0.4s");
  await expect(tooltip).toHaveCSS("animation-timing-function", "cubic-bezier(0.19, 1, 0.22, 1)");
  await page.keyboard.press("Escape");

  const skeleton = page.locator(".crm-skeleton").first();
  const shimmer = () =>
    skeleton.evaluate((element) => {
      const css = getComputedStyle(element, "::after");
      return [css.animationName, css.animationDuration, css.animationIterationCount];
    });
  expect(await shimmer()).toEqual(["skeleton-shimmer", "1.5s", "infinite"]);
  await page.locator("html").evaluate((element) => element.setAttribute("data-motion", "minimum"));
  expect((await shimmer())[0]).toBe("none");
  await expect(frame).toHaveCSS("transition-property", "all");

  await page.locator("html").evaluate((element) => {
    element.setAttribute("data-motion", "default");
    element.setAttribute("data-mode", "night");
  });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  expect((await shimmer())[0]).toBe("none");
  await expect(frame).toHaveCSS("transition-duration", "0s");
  await page.setViewportSize({ width: 360, height: 130 });
  await page.getByRole("button", { name: "Open Dialog", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Confirmation", exact: true });
  const panel = dialog.locator("..");
  await expect(panel).toHaveCSS("animation-name", "none");
  await expect(panel).toHaveCSS("color-scheme", "dark");
  const bounds = await panel.boundingBox();
  expect(bounds?.y).toBe(0);
  expect(bounds?.x ?? 0).toBeGreaterThan(0);
  expect(bounds?.height ?? 0).toBeLessThanOrEqual(130);
  expect(await panel.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
});
