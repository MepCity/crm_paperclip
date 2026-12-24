import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, ignoreFailedResponses, test } from "./support/test";

test("an unsubscribe link is made, and a mass e-mail counts its recipients beforehand", async ({
  page,
  pageErrors,
}) => {
  await page.setViewportSize({ width: 1470, height: 835 });
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);

  await page.goto(`/crm/${slug}/settings/unsubscribe-link`);
  const links = page.getByRole("table");
  await expect(links.getByRole("row", { name: /Default.*Standard page.*-/ })).toBeVisible();
  await page.getByRole("button", { name: "Create Unsubscribe Link" }).click();
  const link = page.getByRole("dialog", { name: "Create Unsubscribe Link" });
  await link.getByRole("textbox", { name: "Link Name" }).fill("Newsletter");
  await link.getByText("Go to another address").click();
  const target = link.getByRole("textbox", { name: "Address to go to" });
  await target.fill("javascript:alert(1)");
  await link.getByRole("button", { name: "Save", exact: true }).click();
  await expect(link.getByText("Enter a full address that starts with https://.")).toBeVisible();
  ignoreFailedResponses(pageErrors, [400]);
  await target.fill("https://example.test/bye");
  await link.getByRole("button", { name: "Save", exact: true }).click();
  await expect(link).toBeHidden();
  await expect(links.getByRole("row", { name: /Newsletter.*example\.test\/bye/ })).toBeVisible();

  await createRecord(page, slug, "Leads", { Last_Name: "No address", Company: "Example" });
  await createRecord(page, slug, "Leads", {
    Last_Name: "Left before",
    Company: "Example",
    Email: "left@example.test",
    Email_Opt_Out: true,
  });
  await page.goto(`/crm/${slug}/tab/Leads/list`);
  for (const name of ["No address", "Left before"])
    await page.getByRole("row", { name }).getByRole("checkbox").check({ force: true });
  await page.getByRole("button", { name: "Send Email" }).click();
  const mail = page.getByRole("dialog", { name: "Create Mass Email" });
  await expect(mail.getByText("0 of 2 records get the message.")).toBeVisible();
  await expect(mail.getByText("Unsubscribed: 1")).toBeVisible();
  await expect(mail.getByText("No valid e-mail address: 1")).toBeVisible();
  // Nobody has a mail account until a provider can be connected.
  await expect(mail.getByText(/no connected (e-)?mail account/i)).toBeVisible();
  await mail.getByRole("button", { name: "Cancel" }).click();

  await page.goto(`/crm/${slug}/tab/Leads/mass-email`);
  await expect(page.getByRole("heading", { name: "Leads: Mass Emails" })).toBeVisible();
  await expect(page.getByText("Nothing is scheduled or being sent.")).toBeVisible();
});

test("the public page needs no login and refuses a link that was made up", async ({
  page,
  pageErrors,
}) => {
  const response = await page.goto("/unsubscribe/made-up");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading")).toHaveText("This link cannot be used");
  await expect(page.getByRole("button")).toHaveCount(0);
  ignoreFailedResponses(pageErrors, [404]);
});
