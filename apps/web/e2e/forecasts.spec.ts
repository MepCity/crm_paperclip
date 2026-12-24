import { DEFAULT_ORGANIZATION_TIME_ZONE, zonedDay } from "@crm/core/format";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, test } from "./support/test";

test("a forecast is configured, gets a target and counts a won deal", async ({ page }) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await page.goto(`/crm/${slug}/tab/Forecasts`);
  await page.getByRole("button", { name: "Configure Now" }).click();
  const dialog = page.getByRole("dialog", { name: "Forecast Configuration" });
  await dialog.getByRole("checkbox", { name: "Deal Revenue" }).check({ force: true });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole("link", { name: "Create Forecast" }).click();
  await page.getByRole("textbox", { name: "Forecast Name" }).fill("Sales");
  await page.getByRole("textbox", { name: "Target of Company" }).fill("2000");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const company = page.getByRole("row", { name: /^Company/ });
  await expect(company).toContainText("0%");

  const account = await createRecord(page, slug, "Accounts", { Account_Name: "Steel" });
  await createRecord(page, slug, "Deals", {
    Deal_Name: "Won",
    Account_Name: { id: account },
    Stage: "Closed Won",
    Closing_Date: zonedDay(new Date(), DEFAULT_ORGANIZATION_TIME_ZONE),
    Amount: 500,
  });
  await page.reload();
  await expect(company).toContainText("25%");
});
