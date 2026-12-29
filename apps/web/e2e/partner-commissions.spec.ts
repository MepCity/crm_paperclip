import { randomBytes } from "node:crypto";
import { DEFAULT_ORGANIZATION_TIME_ZONE, zonedDay } from "@crm/core/format";
import { markOrganizationAddressVerified } from "@crm/core/testing";
import { installApp } from "./support/apps";
import { signUpNewUser } from "./support/auth";
import { createOrganization, openMailSending } from "./support/org";
import { createRecord } from "./support/records";
import { expect, ignoreFailedResponses, test } from "./support/test";

/** ADR 0057: a plan for a program pays its partners, and each sees only its own in the portal. */
test("partners earn by a plan, are paid, and see only their own commissions", async ({
  page,
  browser,
  pageErrors,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1440, height: 900 });
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await installApp(page, "PRM");
  const rand = randomBytes(4).toString("hex");
  const portal = `partners-${rand}`;
  const account = await createRecord(page, slug, "Accounts", { Account_Name: "Buyer" });
  const partners = [
    { name: "North Resale", deal: "North factory", amount: 10_000, earned: "1,000.00" },
    { name: "South Resale", deal: "South hotel", amount: 25_000, earned: "2,500.00" },
  ];
  const companies: string[] = [];
  for (const [index, { name }] of partners.entries()) {
    const id = await createRecord(page, slug, "Partner_Companies", {
      Partner_Company_Name: name,
      Partner_Status: "Qualified",
      Email: `company-${index}-${rand}@example.test`,
    });
    companies.push(id);
    await createRecord(page, slug, "Partner_Contacts", {
      Partner_Company: { id },
      Last_Name: `${name} contact`,
      Email: `contact-${index}-${rand}@example.test`,
    });
  }

  await page.goto(`/crm/${slug}/settings/email-configuration/organization-emails`);
  await page.getByRole("button", { name: "Add Email Address", exact: true }).click();
  await page.getByRole("textbox", { name: "Display Name", exact: true }).fill("Partner desk");
  await page.getByRole("textbox", { name: "Email Address", exact: true }).fill("desk@example.test");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await markOrganizationAddressVerified(slug, "desk@example.test");
  await openMailSending(page, slug);
  const made = await page.request.post("/crm/v2.1/settings/portals", {
    headers: { "X-CRM-ORG": slug, Origin: new URL(page.url()).origin },
    data: { name: "Partner Portal", slug: portal, defaultLanguage: "en" },
  });
  expect(made.ok(), await made.text()).toBe(true);

  await page.goto(`/crm/${slug}/settings/partner-programs/new`);
  const program = page.getByRole("region", { name: "Partner Programs" });
  await program.getByRole("textbox", { name: "Name", exact: true }).fill("Resellers");
  await program.getByRole("radio", { name: "Without tiers" }).check({ force: true });
  await program.getByRole("button", { name: "Save", exact: true }).click();
  await program.getByRole("button", { name: "Add partners" }).click();
  const add = page.getByRole("dialog", { name: "Add partners" });
  for (const { name } of partners) await add.getByText(name, { exact: true }).click();
  await add.getByRole("button", { name: "Add partners" }).click();
  await expect(add).toBeHidden();

  await page.goto(`/crm/${slug}/partner-commissions?tab=plans`);
  await expect(page.getByText("There are no commission plans yet.")).toBeVisible();
  await page.getByRole("link", { name: "New Plan" }).click();
  const step = (number: number) =>
    page.getByRole("button", { name: new RegExp(`^${number}\\. `) }).click();
  await page.getByRole("textbox", { name: "Plan name" }).fill("Reseller commission");
  await page.getByRole("textbox", { name: "Plan code" }).fill("RES-1");
  await step(2);
  await page.getByRole("button", { name: "Add condition" }).click();
  await page.getByRole("combobox", { name: "Field 1" }).selectOption({ label: "Stage" });
  await page.getByRole("combobox", { name: "Value 1" }).selectOption({ label: "Closed Won" });
  await step(4);
  await page.getByRole("textbox", { name: "Rate (%)" }).fill("10");
  await step(5);
  await expect(page.getByRole("combobox", { name: "Partner program" })).toContainText("Resellers");
  await step(6);
  await page.getByRole("combobox", { name: "Approvers: Add recipient" }).selectOption({ index: 1 });
  await step(7);
  await page.getByRole("button", { name: "Start Plan" }).click();
  await expect(page.getByRole("row", { name: /Reseller commission.*Active/ })).toBeVisible();

  const day = zonedDay(new Date(), DEFAULT_ORGANIZATION_TIME_ZONE);
  for (const [index, { deal, amount }] of partners.entries())
    await createRecord(page, slug, "Deals", {
      Deal_Name: deal,
      Account_Name: { id: account },
      Partner_Company: { id: companies[index] },
      Stage: "Closed Won",
      Closing_Date: day,
      Amount: amount,
    });
  await expect(async () => {
    await page.goto(`/crm/${slug}/partner-commissions?tab=approvals`);
    await expect(page.getByRole("link", { name: "Approvals (2)" })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await page.getByRole("checkbox", { name: "Select all" }).check({ force: true });
  await page.getByRole("button", { name: "Approve selected (2)" }).click();
  await expect(page.getByText("No commissions await your approval.")).toBeVisible();

  await page.getByRole("link", { name: "Payouts" }).click();
  await page.getByRole("checkbox", { name: /^Select North Resale/ }).check({ force: true });
  await page.getByRole("textbox", { name: "Note" }).fill("internal remark");
  await page.getByRole("button", { name: "Mark as paid (1)" }).click();
  await expect(page.getByRole("row", { name: /North Resale.*Paid/ })).toBeVisible();

  await page.goto(`/crm/${slug}/settings/partner-programs`);
  await page.getByRole("link", { name: "Resellers" }).click();
  await program.getByRole("tab", { name: "Partner portal" }).click();
  await program.getByText("Deals", { exact: true }).click();
  await program.getByRole("button", { name: "Save", exact: true }).click();
  await expect(program.getByText("Saved.")).toBeVisible();
  const password = `Pass-${randomBytes(12).toString("hex")}`;
  for (const [index, partner] of partners.entries()) {
    const other = partners[1 - index] ?? partner;
    await program.getByRole("button", { name: "Invite partner contact" }).click();
    const invite = page.getByRole("dialog", { name: "Invite partner contact" });
    const contacts = invite.getByRole("combobox", { name: "Partner contact" });
    const option = contacts.locator("option", { hasText: partner.name });
    await contacts.selectOption((await option.getAttribute("value")) ?? "");
    await invite.getByRole("button", { name: "Invite partner contact" }).click();
    await expect(invite).toBeHidden();
    await expect(program.getByRole("row", { name: new RegExp(partner.name) })).toBeVisible();
    // The link of the invitation just sent; that of the partner before is not it.
    const link = program.getByText(/#t=/);
    await expect(link).toBeVisible();
    const target = new URL(await link.innerText());

    const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
    const visitor = await context.newPage();
    await visitor.goto(`${target.pathname}${target.hash}`);
    await visitor.getByTestId("portal-accept-password").fill(password);
    await visitor.getByTestId("portal-accept-confirm").fill(password);
    await visitor.getByTestId("portal-accept-submit").click();
    await visitor.getByRole("link", { name: "Commissions", exact: true }).click();
    const row = visitor.getByRole("row", { name: new RegExp(partner.deal) });
    await expect(row).toContainText(partner.earned);
    await expect(row).toContainText(index ? "to be paid" : "paid on");
    const answer = await context.request.get(`/api/portal/${portal}/commissions`);
    const told = await answer.text();
    expect(told).toContain(partner.deal);
    for (const secret of [other.deal, "Reseller commission", "RES-1", "internal remark"]) {
      expect(told).not.toContain(secret);
      await expect(visitor.getByText(secret)).toHaveCount(0);
    }
    await context.close();
  }
  ignoreFailedResponses(pageErrors, [401]);
});
