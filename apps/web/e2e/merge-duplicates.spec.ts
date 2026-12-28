import { signUpNewUser } from "./support/auth";
import { moduleListDefaultPath, moduleRecordPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, ignoreFailedResponses, test } from "./support/test";

const CONTACTS_TAB = "Contacts";
const LEADS_TAB = "Leads";

test.describe("Find and merge duplicates", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1485, height: 812 });
  });

  test("Contacts: detail menu opens merge flow, searches, and merges records end-to-end", async ({
    page,
    pageErrors,
  }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await page.goto(moduleListDefaultPath(org.slug, CONTACTS_TAB));
    await expect(page.getByRole("table", { name: "Records" })).toBeVisible({ timeout: 15_000 });

    const firstRowLink = page.locator("table tbody tr").first().getByRole("link").first();
    const masterName = (await firstRowLink.innerText()).trim();

    await firstRowLink.click();
    await expect(page.locator("[data-record-frame]")).toBeVisible({ timeout: 15_000 });
    const masterUrl = page.url();

    await page.getByRole("button", { name: "More Options" }).click();
    await page.getByRole("menuitem", { name: "Find and Merge Duplicates" }).click();
    await expect(page.getByRole("heading", { name: "Find and Merge Duplicates" })).toBeVisible();

    const criteria = page.getByRole("region", { name: "Search criteria" });
    await expect(criteria.getByRole("button", { name: /Search Criteria/i })).toHaveCSS(
      "width",
      "260px",
    );
    const firstCriterion = criteria.getByRole("listitem").first();
    await expect(firstCriterion.locator(".merge-criterion-number")).toHaveCSS("width", "30px");
    await expect(firstCriterion.getByRole("button").nth(0)).toHaveCSS("width", "200px");
    await expect(firstCriterion.getByRole("button").nth(1)).toHaveCSS("width", "150px");
    const value = firstCriterion.getByRole("textbox");
    await expect(value.locator("..")).toHaveCSS("width", "370px");
    // The grid sizes the outer control, which includes two 1px borders.
    await expect(value).toHaveCSS("width", "368px");

    // Filter by Last Name contains "Contact" so multiple records match
    const valueInputs = page.getByRole("textbox", { name: "Value field" });
    await valueInputs.nth(0).fill("");
    await valueInputs.nth(1).fill("Contact");
    await valueInputs.nth(2).fill("");
    await valueInputs.nth(3).fill("");
    await valueInputs.nth(4).fill("");
    await valueInputs.nth(5).fill("");

    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByRole("table", { name: "Matching records" })).toBeVisible();

    // Select second record row to reach 2 selected records
    const matchingRows = page.locator("table[aria-label='Matching records'] tbody tr");
    await expect(matchingRows.first()).toBeVisible({ timeout: 10_000 });
    await expect(matchingRows.nth(1)).toBeVisible();
    const duplicateName = (await matchingRows.nth(1).locator("td").nth(1).innerText()).trim();
    await matchingRows.nth(1).locator("label").click();
    await expect(page.getByText("2 records selected")).toBeVisible();

    // Proceed to comparison screen
    const nextButton = page.getByRole("button", { name: "Next", exact: true });
    await expect(nextButton).toBeEnabled();
    await nextButton.click();

    // Verify comparison screen controls
    await expect(page.getByRole("heading", { name: "Merge Records" })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: "Show Conflicts Only" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Merge information" })).toBeVisible();

    // Trigger merge confirmation dialog
    await page.getByRole("button", { name: "Merge", exact: true }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText("Are you sure you want to merge the selected records?"),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Merge", exact: true }).click();

    // After merge, redirect back to master record detail
    await expect(page).toHaveURL(masterUrl, { timeout: 15_000 });
    await expect(page.locator("[data-record-frame]")).toBeVisible();

    // Verify duplicate record is removed from list view and master remains
    await page.goto(moduleListDefaultPath(org.slug, CONTACTS_TAB));
    await expect(page.getByRole("table", { name: "Records" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("link", { name: masterName }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: duplicateName })).toHaveCount(0);

    ignoreFailedResponses(pageErrors, [400]);
  });

  test("Leads: More Options opens merge route", async ({ page, pageErrors }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await page.goto(moduleListDefaultPath(org.slug, LEADS_TAB));
    await expect(page.getByRole("table", { name: "Records" })).toBeVisible({ timeout: 15_000 });
    await page.locator("table tbody tr").first().getByRole("link").first().click();
    await expect(page.locator("[data-record-frame]")).toBeVisible();
    await page.getByRole("button", { name: "More Options" }).click();
    await page.getByRole("menuitem", { name: "Find and Merge Duplicates" }).click();
    await expect(page.getByRole("heading", { name: "Find and Merge Duplicates" })).toBeVisible();
    ignoreFailedResponses(pageErrors, [400]);
  });

  test("wraps a 100-character unbroken value inside its comparison cell", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 812 });
    await signUpNewUser(page);
    const { slug } = await createOrganization(page);
    const lastName = "Wrap comparison";
    const longValue = "W".repeat(100);
    const recordId = await createRecord(page, slug, CONTACTS_TAB, {
      Last_Name: lastName,
      Description: longValue,
    });
    await createRecord(page, slug, CONTACTS_TAB, { First_Name: "Duplicate", Last_Name: lastName });

    await page.goto(moduleRecordPath(slug, CONTACTS_TAB, recordId));
    await page.getByRole("button", { name: "More Options" }).click();
    await page.getByRole("menuitem", { name: "Find and Merge Duplicates" }).click();
    const criteria = page.getByRole("textbox", { name: "Value field" });
    await expect(criteria.nth(1)).toHaveValue(lastName);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const matches = page.getByRole("table", { name: "Matching records" });
    await matches
      .getByRole("row")
      .filter({ hasText: `Duplicate ${lastName}` })
      .locator("label")
      .click();
    await page.getByRole("button", { name: "Next", exact: true }).click();

    const cell = page.getByRole("cell").filter({ hasText: longValue });
    await expect(cell).toBeVisible();
    await expect
      .poll(() =>
        cell.evaluate((element, value) => {
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (node.textContent !== value) continue;
            const range = document.createRange();
            range.selectNodeContents(node);
            const lines = [...range.getClientRects()];
            const bounds = element.getBoundingClientRect();
            return (
              lines.length > 1 &&
              lines.every((line) => line.left >= bounds.left && line.right <= bounds.right)
            );
          }
          return false;
        }, longValue),
      )
      .toBe(true);
  });
});
