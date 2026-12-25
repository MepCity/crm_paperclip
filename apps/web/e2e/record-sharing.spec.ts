import { createStandardManagerUser } from "@crm/core/testing";
import { signIn, signUpNewUser } from "./support/auth";
import {
  LEADS_MODULE,
  moduleListCustomPath,
  moduleListDefaultPath,
  moduleRecordPath,
} from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, test } from "./support/test";

const NAME = "Harbourmaster";

test("a lead is shared, found by the other person, and taken back", async ({ page, browser }) => {
  test.setTimeout(240_000);
  await signUpNewUser(page, { name: "Ada Admin" });
  const { slug } = await createOrganization(page);
  const lead = await createRecord(page, slug, LEADS_MODULE, { Last_Name: NAME, Company: "Port" });
  const member = await createStandardManagerUser(slug);
  const context = await browser.newContext();
  const other = await context.newPage();
  try {
    await signIn(other, member);
    const path = moduleRecordPath(slug, LEADS_MODULE, lead);
    await other.goto(moduleListDefaultPath(slug, LEADS_MODULE));
    await expect(other.getByRole("button", { name: "Custom views" })).toBeVisible();
    await expect(other.getByRole("link", { name: NAME })).toHaveCount(0);

    // Shared for reading, with the member told.
    await page.goto(path);
    const header = page.locator("[data-record-header]");
    const openDialog = async () => {
      await header.getByRole("button", { name: "More Options" }).click();
      await page.getByRole("menuitem", { name: "Share", exact: true }).click();
    };
    await openDialog();
    const dialog = page.getByRole("dialog", { name: "Sharing Lead" });
    const share = dialog.getByRole("button", { name: "Share", exact: true });
    await expect(share).toBeDisabled();
    await dialog.getByRole("button", { name: "Add members", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Add members" });
    await picker
      .getByRole("list", { name: "Available" })
      .getByRole("button", { name: "Standard Manager" })
      .click();
    await picker.getByRole("button", { name: "Add", exact: true }).click();
    await expect(picker).toHaveCount(0);
    await dialog.getByLabel("Permission", { exact: true }).selectOption({ label: "Read Only" });
    await share.click();
    await expect(dialog).toHaveCount(0);
    await expect(header.getByRole("img", { name: "Shared with some" })).toBeVisible();

    // The bell leads to the record, which can only be read.
    await other.reload();
    await other.getByRole("button", { name: /^Signals/ }).click();
    await other.getByText("Ada Admin shared a record with you (Lead)").click();
    await expect(other).toHaveURL(new RegExp(`${lead}$`));
    const theirs = other.locator("[data-record-header]");
    await expect(theirs).toContainText(NAME);
    await expect(theirs.getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);
    await other.goto(moduleListCustomPath(slug, LEADS_MODULE, "shared-to-me-leads"));
    await expect(other.locator("[data-view-pill]")).toHaveText("Leads Shared to Me");
    await expect(other.getByRole("link", { name: NAME })).toBeVisible();

    // More rights, then none: already-shared records open Sharing Information first.
    await openDialog();
    const summary = page.getByRole("dialog", { name: "Sharing Information" });
    await summary.getByRole("button", { name: "View Summary", exact: true }).click();
    const manage = page.getByRole("dialog", { name: "Manage Sharing" });
    await manage.getByLabel("Access of Standard Manager").selectOption({ label: "Read/Write" });
    await manage.getByRole("button", { name: "Done", exact: true }).click();
    await expect(manage).toHaveCount(0);
    await other.goto(path);
    await expect(theirs.getByRole("link", { name: "Edit", exact: true })).toBeVisible();

    await openDialog();
    await summary.getByRole("button", { name: "View Summary", exact: true }).click();
    await manage.getByRole("button", { name: "Revoke Sharing" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Revoke Sharing" }).click();
    await expect(header.getByRole("img", { name: "Shared with some" })).toHaveCount(0);
    await other.goto(moduleListCustomPath(slug, LEADS_MODULE, "shared-to-me-leads"));
    await expect(other.locator("[data-view-pill]")).toHaveText("Leads Shared to Me");
    await expect(other.getByRole("link", { name: NAME })).toHaveCount(0);
    await other.goto(path);
    await expect(other.getByText(NAME)).toHaveCount(0);
  } finally {
    await context.close();
  }
});
