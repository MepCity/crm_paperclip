import { createStandardManagerUser } from "@crm/core/testing";
import type { Page } from "@playwright/test";
import { signIn, signUpNewUser } from "./support/auth";
import {
  LEADS_MODULE,
  moduleListDefaultPath,
  moduleRecordEditPath,
  moduleRecordPath,
} from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, test } from "./support/test";

const PHONE = "+905417008919";
const MASK = "+90541*******";

/** Every answer the browser got from the application, so that a value nobody drew is found too. */
function listen(page: Page) {
  const answers: Promise<string>[] = [];
  page.on("response", (response) => {
    if (/json|html|x-component/.test(response.headers()["content-type"] ?? ""))
      answers.push(response.text().catch(() => ""));
  });
  // The body of an answer that the next page cut off never arrives, so none is waited for longer.
  const late = () => new Promise<string>((done) => setTimeout(done, 5_000, ""));
  return async () => {
    const texts = await Promise.all(answers.map((answer) => Promise.race([answer, late()])));
    expect(texts.filter(Boolean).length).toBeGreaterThan(3);
    return texts.some((text) => text.includes("7008919"));
  };
}

/** Covers the last seven characters of the telephone numbers of a module for all but administrators. */
async function maskPhones(page: Page, slug: string, module: string) {
  await page.goto(`/crm/${slug}/settings/field-masking`);
  const settings = page.getByRole("region", { name: "Field Masking" });
  const toggle = settings.getByRole("switch", { name: "Field Masking" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await settings.getByLabel("Module", { exact: true }).selectOption({ label: module });
  await page.getByLabel("Add a field").selectOption({ label: "Phone" });
  await page
    .getByLabel("Mask of Phone", { exact: true })
    .selectOption({ label: "Last characters" });
  await page.getByLabel("Number of masked characters of Phone").fill("7");
  await page.getByRole("button", { name: /Profiles that may see Phone/ }).click();
  await page.getByRole("option", { name: "Administrator" }).click();
  await page.keyboard.press("Escape");
  // Converting a lead copies its number; that of a contact has no copies.
  if (module === "Leads")
    await page.getByRole("button", { name: "Mask the copies of Phone too" }).click();
  await settings.locator("footer").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
}

// ADR 0053: one person sets the mask and may lift it, the other only ever gets the mask.
test("a masked phone number is shown to one person and kept from another", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await signUpNewUser(page, { name: "Ada Admin" });
  const { slug } = await createOrganization(page);
  const member = await createStandardManagerUser(slug);
  const id = await createRecord(page, slug, LEADS_MODULE, {
    ...{ Last_Name: "Maskeli", Company: "Example" },
    Phone: PHONE,
    // The other person may open and edit the record.
    Owner: { id: member.userId },
  });
  await maskPhones(page, slug, "Leads");

  // The administrator gets the mask first and the value on request.
  await page.goto(moduleRecordPath(slug, LEADS_MODULE, id));
  await expect(page.getByText(MASK).first()).toBeVisible();
  await expect(page.getByText(PHONE)).toHaveCount(0);
  await page.getByRole("button", { name: "Show Phone" }).first().click();
  await expect(page.getByText(PHONE).first()).toBeVisible();
  await page.goto(`/crm/${slug}/settings/audit-log`);
  await expect(page.getByText(/Maskeli/).first()).toBeVisible();

  const context = await browser.newContext();
  const user = await context.newPage();
  const told = listen(user);
  try {
    await signIn(user, member);
    await user.goto(moduleListDefaultPath(slug, LEADS_MODULE));
    await expect(user.getByText(MASK).first()).toBeVisible();
    await user.goto(moduleRecordPath(slug, LEADS_MODULE, id));
    await expect(user.getByText(MASK).first()).toBeVisible();
    await expect(user.getByRole("button", { name: "Show Phone" })).toHaveCount(0);

    // Saving another field leaves the number alone.
    await user.goto(moduleRecordEditPath(slug, LEADS_MODULE, id));
    await user.getByRole("textbox", { name: "Company", exact: true }).fill("Renamed");
    await user.getByRole("button", { name: "Save", exact: true }).click();
    await expect(user).toHaveURL(new RegExp(`${moduleRecordPath(slug, LEADS_MODULE, id)}$`));
    await expect(user.getByText("Renamed").first()).toBeVisible();
    expect(await told()).toBe(false);
  } finally {
    await context.close();
  }

  await page.goto(moduleRecordPath(slug, LEADS_MODULE, id));
  await page.getByRole("button", { name: "Show Phone" }).first().click();
  await expect(page.getByText(PHONE).first()).toBeVisible();
});

test("the cards that introduce a contact show only the mask of the number", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await signUpNewUser(page, { name: "Ada Admin" });
  const { slug } = await createOrganization(page);
  const member = await createStandardManagerUser(slug);
  const owned = { Owner: { id: member.userId } };
  const company = await createRecord(page, slug, "Accounts", {
    ...{ ...owned, Account_Name: "Example Company" },
  });
  const contact = await createRecord(page, slug, "Contacts", {
    ...{ ...owned, Last_Name: "Maskeli", Account_Name: { id: company }, Phone: PHONE },
  });
  const product = await createRecord(page, slug, "Products", { Product_Name: "Part" });
  const quote = await createRecord(page, slug, "Quotes", {
    ...{ ...owned, Subject: "Offer", Account_Name: { id: company }, Contact_Name: { id: contact } },
    Quoted_Items: [{ Product_Name: { id: product }, Quantity: 1, List_Price: 1 }],
  });
  await maskPhones(page, slug, "Contacts");

  const context = await browser.newContext();
  const user = await context.newPage();
  const told = listen(user);
  try {
    await signIn(user, member);
    for (const [module, id, card] of [
      ["Accounts", company, "Contacts summary"],
      ["Quotes", quote, "Company and contact"],
    ] as const) {
      await user.goto(moduleRecordPath(slug, module, id));
      const region = user.getByRole("region", { name: card });
      await expect(region.getByRole("link", { name: "Maskeli" })).toBeVisible();
      await expect(region.getByText(MASK)).toBeVisible();
    }
    expect(await told()).toBe(false);
  } finally {
    await context.close();
  }
});
