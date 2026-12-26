import { createStandardManagerUser } from "@crm/core/testing";
import { signIn, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("My Jobs screen, review logs and approval/review process settings screens", async ({
  page,
}) => {
  const failed: string[] = [];
  page.on("response", (res) => {
    // 404/500 unexpected errors
    if (res.status() >= 400) failed.push(`${res.status()} ${res.url()}`);
  });

  await signUpNewUser(page);
  const org = await createOrganization(page);

  // 1. Navigate to My Jobs page (/crm/[slug]/tab/Approvals)
  await page.goto(`/crm/${org.slug}/tab/Approvals`);
  await expect(page.getByRole("heading", { name: "My Jobs" })).toBeVisible();

  // 2. Verify 4 tabs and count badges
  const blueprintTab = page.getByRole("tab", { name: /Blueprint/ });
  const approvalTab = page.getByRole("tab", { name: /Approvals/ });
  const reviewTab = page.getByRole("tab", { name: /Reviews/ });
  const visionTab = page.getByRole("tab", { name: /Image Validation/ });

  await expect(blueprintTab).toBeVisible();
  await expect(approvalTab).toBeVisible();
  await expect(reviewTab).toBeVisible();
  await expect(visionTab).toBeVisible();

  // Default selected tab is Reviews
  await expect(reviewTab).toHaveAttribute("aria-selected", "true");

  // 3. Switch to Blueprint tab
  await blueprintTab.click();
  await expect(blueprintTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("columnheader", { name: "Blueprint" })).toBeVisible();
  await expect(page.getByText("No pending approvals")).toBeVisible();

  // 4. Switch to Image validation tab
  await visionTab.click();
  await expect(visionTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("columnheader", { name: "Pending Images" })).toBeVisible();
  await expect(page.getByText("No pending approvals")).toBeVisible();

  // 5. The review logs link only shows on the Reviews tab
  await expect(page.getByRole("link", { name: "Review Logs" })).toHaveCount(0);
  await reviewTab.click();
  await expect(reviewTab).toHaveAttribute("aria-selected", "true");

  // Navigate to Review Logs page
  const historyLink = page.getByRole("link", { name: "Review Logs" });
  await historyLink.click();
  await expect(page).toHaveURL(`/crm/${org.slug}/tab/Approvals/history`);
  await expect(page.getByRole("heading", { name: "Review History" })).toBeVisible();

  // Return to My Jobs
  await page.getByRole("link", { name: "Back to records to review" }).click();
  await expect(page).toHaveURL(`/crm/${org.slug}/tab/Approvals`);

  // 6. Navigate to Settings > Approval Processes
  await page.goto(`/crm/${org.slug}/settings/approval-processes`);
  await expect(page.getByRole("heading", { name: "Approval Processes" })).toBeVisible();
  await expect(page.getByText("No approval process has been set up yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Create Approval Process" }).first()).toBeVisible();

  // 7. Navigate to Settings > Review Processes
  await page.goto(`/crm/${org.slug}/settings/review-processes`);
  await expect(page.getByRole("heading", { name: "Review Processes" })).toBeVisible();

  // Check §4.2 empty state
  await expect(page.getByRole("heading", { name: "Review Information Manually" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Improve Data Collection" })).toBeVisible();

  // Create new review process
  await page.getByRole("link", { name: "Create New Process" }).click();
  await expect(page).toHaveURL(`/crm/${org.slug}/settings/review-processes/new`);
  await expect(page.getByRole("heading", { name: "New Review Process" })).toBeVisible();

  await page.getByLabel("Process name").fill("Check deals");
  await page.getByRole("checkbox", { name: "Amount", exact: true }).check();
  await page.getByRole("checkbox", { name: /Test User/ }).check();
  await page.getByRole("button", { name: "Save" }).click();

  // Should navigate back to list and show newly created process
  await expect(page).toHaveURL(`/crm/${org.slug}/settings/review-processes`);
  await expect(page.getByRole("link", { name: "Check deals", exact: true })).toBeVisible();

  expect(failed).toEqual([]);
});

test("two ordered rules route a request to two parallel approvers", async ({ page, browser }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const list = `/crm/${org.slug}/settings/approval-processes`;
  const second = await createStandardManagerUser(org.slug);
  const process = page.getByRole("link", { name: "Large deals", exact: true });

  await page.goto(list);
  await page.getByRole("link", { name: "Create Approval Process" }).click();
  await page.getByLabel("Process name").fill("Large deals");
  await page.getByLabel("Description").fill("Uses two review routes");
  await page.getByLabel("Records that meet these conditions").check();
  await page.getByLabel("Field 1", { exact: true }).selectOption("Amount");
  await page.getByLabel("Operator 1").selectOption("greater_equal");
  await page.getByLabel("Value 1", { exact: true }).fill("50000");
  await page.getByRole("checkbox", { name: /Test User/ }).check();
  await page.getByRole("button", { name: "+ Add Step" }).click();
  const secondStage = page.getByRole("group", { name: "Step 2", exact: true });
  await secondStage.getByRole("checkbox", { name: /Standard Manager/ }).check();
  await page.getByRole("combobox", { name: "Stage order", exact: true }).selectOption("parallel");
  const approved = page.getByRole("region", { name: "Actions", exact: true });
  await approved.getByLabel(/When Approved:.*Add Action/i).selectOption("field_update");
  await approved.getByRole("combobox", { name: "Field", exact: true }).selectOption("Next_Step");
  await approved.getByLabel("Value", { exact: true }).fill("Send contract");
  await page.getByRole("button", { name: "Add Rule" }).click();
  await page.getByLabel("Step 1 approver type").selectOption("record_owner");
  await page.getByRole("button", { name: "Reorder Rules" }).click();
  await expect(page.getByRole("button", { name: "Save New Order" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(list);

  // The stored process comes back into the form after a reload.
  await process.click();
  await expect(page.getByRole("heading", { name: /Large deals/ })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Value 1", { exact: true })).toHaveValue("50000");
  await expect(page.getByRole("combobox", { name: "Stage order", exact: true })).toHaveValue(
    "parallel",
  );
  await expect(approved.getByLabel("Value", { exact: true })).toHaveValue("Send contract");
  await page.getByRole("button", { name: "Rule 2", exact: true }).click();
  await expect(page.getByLabel("Step 1 approver type")).toHaveValue("record_owner");

  const headers = { "X-CRM-ORG": org.slug, Origin: new URL(page.url()).origin };
  const create = async (module: string, data: object): Promise<string> => {
    const response = await page.request.post(`/crm/v2.2/${module}`, {
      headers,
      data: { data: [data] },
    });
    expect(response.ok()).toBe(true);
    return (await response.json()).data[0].details.id;
  };
  const account = await create("Accounts", { Account_Name: "Approval account" });
  const deal = await create("Deals", {
    Deal_Name: "Approval deal",
    Account_Name: { id: account },
    Stage: "Qualification",
    Closing_Date: "2026-12-31",
    Amount: 60000,
  });

  const other = await browser.newContext();
  try {
    const reviewer = await other.newPage();
    await signIn(reviewer, second);
    const jobs = `/crm/${org.slug}/tab/Approvals`;
    await reviewer.goto(jobs);
    await reviewer.getByRole("tab", { name: /Approvals/ }).click();
    await reviewer.getByRole("button", { name: "Approval deal" }).click();
    const reviewerPanel = reviewer.getByTestId("item-detail-panel");
    await expect(reviewerPanel.getByText("Step 1, Step 2", { exact: true })).toBeVisible();
    await expect(reviewerPanel.getByText("Rule 1", { exact: true })).toBeVisible();

    // The second approver can decide before the first stage.
    await reviewerPanel.getByRole("button", { name: "Approve", exact: true }).click();
    const secondDialog = reviewer.getByRole("dialog").filter({ hasText: "Approve Record" }).last();
    await secondDialog.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(secondDialog).toHaveCount(0);
    const inProgress = await page.request.get(`/crm/v2.1/Deals/${deal}/approval`, { headers });
    expect((await inProgress.json()).approval.stages).toMatchObject([{ step: 1, name: "Step 1" }]);

    await page.goto(jobs);
    await page.getByRole("tab", { name: /Approvals/ }).click();
    const row = page.getByRole("button", { name: "Approval deal" });
    await row.click();
    const panel = page.getByTestId("item-detail-panel");
    await panel.getByRole("button", { name: "Approve", exact: true }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "Approve Record" }).last();
    await dialog.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(row).toHaveCount(0);
  } finally {
    await other.close();
  }
  const stored = await page.request.get(`/crm/v2.2/Deals/${deal}`, { headers });
  expect((await stored.json()).data[0].Next_Step).toBe("Send contract");

  await page.goto(list);
  await page.getByRole("button", { name: "More actions for Large deals" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("No approval process has been set up yet.")).toBeVisible();
});
