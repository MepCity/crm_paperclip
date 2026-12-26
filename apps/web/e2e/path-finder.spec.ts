import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("creates and edits a PathFinder, tracks a lead and opens its reports", async ({ page }) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const path = `/crm/${slug}/settings/commandcenter/path-finder`;
  await page.goto(path);
  await page.getByRole("button", { name: "Configure PathFinder" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "PathFinder Name" }).fill("Lead tracking");
  await dialog.getByRole("textbox", { name: "Description" }).fill("Lead follow-up");
  await dialog.getByRole("button", { name: "Next" }).click();

  await page.getByRole("button", { name: "Add stage" }).click();
  const first = page.getByRole("group", { name: "Stage 1", exact: true });
  await first.getByRole("textbox", { name: "Stage name" }).fill("Opened");
  await page.getByRole("button", { name: "Add stage" }).click();
  const second = page.getByRole("group", { name: "Stage 2", exact: true });
  await second.getByRole("textbox", { name: "Stage name" }).fill("Closed");
  await second.getByRole("combobox", { name: "Listens to Signals" }).selectOption("record_edit");
  await second.getByRole("checkbox", { name: "End state" }).check();
  await page.getByRole("button", { name: "Start tracking", exact: true }).click();
  await expect(page.getByText("Active", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("textbox", { name: "Description" }).first().fill("Updated follow-up");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.getByText("Updated follow-up")).toBeVisible();

  const response = await page.request.post("/crm/v2.2/Leads", {
    headers: { Origin: new URL(page.url()).origin, "X-CRM-ORG": slug },
    data: { data: [{ Last_Name: "Tracked", Company: "Example", Email: "trace@example.test" }] },
  });
  expect(response.ok()).toBe(true);
  await page.getByRole("link", { name: "Records", exact: true }).click();
  await page.waitForURL(/tab=records/);
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole("link", { name: "Tracked", exact: true })).toBeVisible({
      timeout: 500,
    });
  }).toPass({ timeout: 15_000 });
  await page.getByRole("link", { name: "Tracked", exact: true }).click();
  await expect(
    page.getByRole("table", { name: "Visits" }).getByText("Opened", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Reports", exact: true }).click();
  await page.getByRole("link", { name: "Journey report", exact: true }).click();
  await expect(page.getByRole("img", { name: "Closed", exact: true })).toBeVisible();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export as PNG" }).click();
  expect((await downloaded).suggestedFilename()).toBe("Lead tracking.png");
});
