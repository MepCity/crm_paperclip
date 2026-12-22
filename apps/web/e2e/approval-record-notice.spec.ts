import { createStandardManagerUser } from "@crm/core/testing";
import { signIn, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

// ADR 0018 §5 (A5-27): a record waiting for approval says so on its page, names who decides,
// and does not offer Edit or Delete to a user the lock would refuse.
test("a pending approval shows on the record page and hides what the lock refuses", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await signUpNewUser(page, { name: "Ada Admin" });
  const organization = await createOrganization(page);
  const headers = { "X-CRM-ORG": organization.slug, Origin: new URL(page.url()).origin };
  const options = await (
    await page.request.get("/crm/v2.1/settings/approval_processes/actions/options", { headers })
  ).json();
  const admin = (options.users as { id: string; name: string }[]).find(
    (user) => user.name === "Ada Admin",
  );
  if (!admin) throw new Error("Administrator missing from the approver options");
  const created = await page.request.post("/crm/v2.1/settings/approval_processes", {
    headers,
    data: {
      name: "Lead check",
      module: "Leads",
      trigger: "create",
      steps: [{ name: "Check", approvers: { kind: "users", refs: [admin.id] }, rule: "any" }],
      active: true,
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();

  const member = await createStandardManagerUser(organization.slug);
  const context = await browser.newContext();
  const user = await context.newPage();
  try {
    await signIn(user, member);
    const userHeaders = { "X-CRM-ORG": organization.slug, Origin: new URL(user.url()).origin };
    const response = await user.request.post("/crm/v2.2/Leads", {
      headers: userHeaders,
      data: { data: [{ Last_Name: "Waiting lead", Company: "Waiting Co" }] },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    const leadId = (await response.json()).data[0].details.id as string;
    const leadPath = `/crm/${organization.slug}/tab/Leads/${leadId}`;

    await user.goto(leadPath);
    const notice = user.getByTestId("record-approval-notice");
    await expect(notice).toContainText("This record is waiting for approval (Lead check).");
    await expect(notice).toContainText("To be decided by: Ada Admin");
    await expect(notice).toContainText("Only the approvers and administrators can change it");
    await expect(user.getByRole("heading", { name: /Waiting lead/ })).toBeVisible();
    await expect(user.getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);
    await expect(user.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    await expect(
      user.locator(
        "[data-lead-status-ribbon] [data-disabled], [data-lead-status-ribbon] [aria-busy]",
      ),
    ).not.toHaveCount(0);
    await user.getByRole("button", { name: "More options" }).click();
    await expect(user.getByRole("menuitem", { name: "Delete", exact: true })).toHaveCount(0);
    await user.keyboard.press("Escape");

    // The approver keeps Edit and sees no lock line.
    await page.goto(leadPath);
    await expect(page.getByTestId("record-approval-notice")).toContainText("Ada Admin");
    await expect(page.getByTestId("record-approval-notice")).not.toContainText("Only the");
    await expect(
      page
        .getByRole("link", { name: "Edit", exact: true })
        .or(page.getByRole("button", { name: "Edit", exact: true })),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});
