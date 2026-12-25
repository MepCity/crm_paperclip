import { signUpNewUser } from "./support/auth";
import { moduleListDefaultPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { openHydratedList } from "./support/own-browser-navigation";
import { expect, test } from "./support/test";

for (const module of ["Leads", "Contacts", "Accounts", "Deals"] as const) {
  test(`${module} flags records whose next activity is open and links to it`, async ({ page }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    const bulkRequests: string[] = [];
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        new URL(request.url()).pathname === `/crm/v2.2/${module}/bulk`
      )
        bulkRequests.push(request.url());
    });
    await openHydratedList(
      page,
      `${moduleListDefaultPath(org.slug, module)}?presentation=table&per_page=100&page=3`,
    );
    const table = page.getByRole("table", { name: "Records" });
    await expect(table.locator("tbody tr").first()).toBeVisible();
    const ribbons = table.locator("[data-part=activity-ribbon]");
    await expect(ribbons.first()).toBeVisible();
    await expect(ribbons.first()).toHaveAttribute("data-due", /^(overdue|today|upcoming)$/);
    await expect(ribbons.first()).toHaveAttribute("href", /\/tab\/(Tasks|Meetings|Calls)\/\d+$/);
    await expect(ribbons.first().locator("xpath=ancestor::td")).toHaveAttribute(
      "data-part",
      "badge",
    );
    await page.waitForLoadState("networkidle");
    expect(bulkRequests).toEqual([]);
  });
}
