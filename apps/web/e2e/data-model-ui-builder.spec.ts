import type { Locator, Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { AUTH_NAVIGATION_TIMEOUT_MS, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

async function darkTheme(page: Page) {
  const response = await page.request.put("/api/personal-settings/display", {
    headers: { Origin: new URL(page.url()).origin },
    data: { mode: "night" },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

async function expectDarkContrast(heading: Locator) {
  await expect(heading).toBeVisible();
  const colors = await heading.evaluate((node) => {
    const sheet = node.closest(".canvas-sheet");
    if (!sheet) throw new Error("Heading has no component sheet.");
    const luminance = (color: string) => {
      const channels = color
        .match(/[\d.]+/g)
        ?.slice(0, 3)
        .map(Number);
      if (channels?.length !== 3) throw new Error(`Unexpected color: ${color}`);
      return channels.reduce((sum, channel, index) => {
        const srgb = channel / 255;
        const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
        return sum + linear * ([0.2126, 0.7152, 0.0722][index] ?? 0);
      }, 0);
    };
    const background = luminance(getComputedStyle(sheet).backgroundColor);
    const foreground = luminance(getComputedStyle(node).color);
    return {
      scheme: getComputedStyle(sheet).colorScheme,
      background,
      contrast: (foreground + 0.05) / (background + 0.05),
    };
  });
  expect(colors.scheme).toBe("dark");
  expect(colors.background).toBeLessThan(0.1);
  expect(colors.contrast).toBeGreaterThanOrEqual(4.5);
}

test("the data model is found on the map and in the list, and a component reaches a member", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const settings = `/crm/${org.slug}/settings`;
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });

  await page.goto(`${settings}/data-model`);
  await button("Create Model").click();
  await expectNoA11yViolations(page, { include: ["main"] });
  await page.goto(`${settings}/data-model?view=list&focus=Contacts`);
  await expect(page.getByRole("button", { name: "Contacts to Accounts" }).first()).toBeVisible();
  await expectNoA11yViolations(page, { include: ["main"] });

  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(`/crm/v2.2/${path}`, {
      headers: { "X-CRM-ORG": org.slug, Origin: new URL(page.url()).origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { data } = await post("Contacts", { data: [{ Last_Name: "Lovelace" }] });

  await darkTheme(page);
  await page.goto(`${settings}/ui-builder`);
  await button("Create Component").click();
  await page.getByLabel("Name *", { exact: true }).fill("People");
  await button("Save").click();
  await expect(page.getByText("What do you want to start with?")).toBeVisible();
  await page
    .getByRole("button", { name: /Module list$/ })
    .last()
    .click();
  await expectDarkContrast(page.locator(".ui-component").getByText("Records", { exact: true }));
  // What is missing leads to the part that lacks it.
  const module = page
    .getByRole("complementary", { name: /Settings of the chosen/ })
    .getByLabel(/^Module/);
  for (const part of ["records", "New record"]) {
    await button("Review and Publish").click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: `"${part}" has no module.` })
      .click();
    await module.selectOption("Contacts");
  }
  await button("Run").click();
  await expectDarkContrast(page.locator(".ui-component").getByText("Records", { exact: true }));
  await button("Run").click();
  await expectNoA11yViolations(page);
  await button("Review and Publish").click();
  await page.getByRole("dialog").getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("SlyteUI · Published")).toBeVisible();
  await button("Places (0)").click();
  const places = page.getByRole("dialog");
  await places.getByLabel("Where").selectOption("tab");
  await places.getByRole("button", { name: "Add", exact: true }).click();
  await expect(places.getByText("People was added.")).toBeVisible();
  await expectNoA11yViolations(page);

  await page.goto(`${settings}/users`);
  const email = `bea-${crypto.randomUUID()}@example.test`;
  await page.getByRole("button", { name: "New User" }).click();
  const invite = page.getByRole("dialog", { name: "Invite member" });
  await invite.getByRole("textbox", { name: "Email" }).fill(email);
  await invite.getByRole("button", { name: "Create invitation" }).click();
  const link = (await invite.getByText(/\/invite\//).innerText()).trim();
  const context = await browser.newContext();
  try {
    const bea = await context.newPage();
    await bea.goto(link);
    await bea.getByRole("link", { name: "Sign up" }).click();
    await bea.getByRole("textbox", { name: "Name" }).fill("Bea Member");
    await bea.getByRole("textbox", { name: "Email" }).fill(email);
    await bea.getByLabel("Password").fill("long-password-1");
    await bea.getByRole("button", { name: "Sign up" }).click();
    await expect(bea).toHaveURL(link, { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
    await bea.getByRole("button", { name: `Join ${org.name}` }).click();
    await expect(bea).toHaveURL(new RegExp(`/crm/${org.slug}`), {
      timeout: AUTH_NAVIGATION_TIMEOUT_MS,
    });

    await darkTheme(bea);
    await bea.reload();
    await bea
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "People", exact: true })
      .click();
    const row = bea.getByRole("main").getByText("Lovelace");
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expectDarkContrast(bea.locator(".ui-component").getByText("Records", { exact: true }));
    await expectDarkContrast(
      bea.getByRole("table", { name: "records" }).getByRole("columnheader").nth(1),
    );
    await expect(bea.locator(".ui-component-rows")).toHaveCSS(
      "background-color",
      "rgb(27, 32, 44)",
    );
    await expect(bea.getByRole("main").getByRole("button", { name: "New record" })).toBeVisible();
    await row.click();
    await expect(bea).toHaveURL(new RegExp(`/tab/Contacts/${data[0].details.id}`));

    for (const path of ["data-model", "ui-builder"]) {
      await bea.goto(`${settings}/${path}`);
      await expect(bea.getByText(/not found|could not be found/i).first()).toBeVisible();
    }
  } finally {
    await context.close();
  }
});
