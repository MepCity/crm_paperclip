import { createStandardManagerUser } from "@crm/core/testing";
import { signIn, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("an administrator sets a manager, switches the hierarchy and switches back", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await signUpNewUser(page, { name: "Ada Admin" });
  const { slug } = await createOrganization(page);
  // Two people in the same role: by roles neither sees the other.
  const lead = await createStandardManagerUser(slug);
  const report = await createStandardManagerUser(slug);
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const [boss, rep] = await Promise.all(contexts.map((context) => context.newPage()));
    if (!boss || !rep) throw new Error("No pages");
    await signIn(boss, lead);
    await signIn(rep, report);
    const headers = { "X-CRM-ORG": slug, Origin: new URL(page.url()).origin };
    const created = await rep.request.post("/crm/v2.2/Leads", {
      headers,
      data: { data: [{ Last_Name: "Lighthouse", Company: "Harbour" }] },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const id = (await created.json()).data[0].details.id as string;
    const seen = async () =>
      (await boss.request.get(`/crm/v2.2/Leads/${id}`, { headers })).status() === 200;
    expect(await seen()).toBe(false);

    // Administrators set managers on the user's page before the switch too.
    const people = (
      await (await page.request.get("/crm/v9/settings/member_access", { headers })).json()
    ).members as { userId: string; name: string }[];
    const nameOf = (userId: string) => people.find((one) => one.userId === userId)?.name ?? "";
    expect(nameOf(report.userId)).not.toBe("");
    await page.goto(`/crm/${slug}/settings/users`);
    await page.locator(`[data-user-row="${report.userId}"] button`).click();
    await page.getByRole("button", { name: "Edit user" }).click();
    await page
      .getByRole("button", { name: `The person ${nameOf(report.userId)} reports to` })
      .click();
    await page.getByRole("option", { name: nameOf(lead.userId) }).click();
    await expect(page.getByTestId("user-detail-sections")).toContainText(nameOf(lead.userId));
    expect(await seen()).toBe(false);

    await page.goto(`/crm/${slug}/settings/company-details`);
    await page.getByRole("link", { name: "Hierarchy Preference" }).click();
    await expect(page.getByRole("radio", { name: "Role Hierarchy" })).toBeChecked();

    const change = async (name: string) => {
      await page.getByText(name, { exact: true }).first().click();
      await page.getByRole("button", { name: "Save" }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toContainText("you can switch back at any time");
      await dialog.getByRole("button", { name: "Switch" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();
    };
    await change("Reporting Hierarchy");
    await expect.poll(seen).toBe(true);
    await page.goto(`/crm/${slug}/settings/users`);
    await page.locator(`[data-user-row="${report.userId}"] button`).click();
    await expect(page.getByTestId("user-detail-sections")).toContainText("Reports To");

    await page.goto(`/crm/${slug}/settings/hierarchy`);
    await change("Role Hierarchy");
    await expect.poll(seen).toBe(false);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
