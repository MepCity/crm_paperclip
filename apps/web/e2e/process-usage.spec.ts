import { expectNoA11yViolations } from "./support/a11y";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, test } from "./support/test";

test("an administrator reads what blueprints, reviews and functions did", async ({ page }) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const settings = `/crm/${slug}/settings`;
  const chosen = (label: string) => page.getByRole("combobox", { name: label, exact: true });

  await test.step("blueprints", async () => {
    await page.goto(`${settings}/blueprint`);
    const active = page
      .getByRole("row", { name: /Lead nurturing process/ })
      .getByRole("switch")
      .first();
    await active.press("Space");
    await expect(active).toBeChecked();
    const id = await createRecord(page, slug, "Leads", { Last_Name: "Kaya", Company: "Steel" });
    await page.goto(`/crm/${slug}/tab/Leads/${id}`);
    await page.getByRole("button", { name: "Gather details", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Gather details" });
    await form.getByRole("textbox", { name: "Email" }).fill("kaya@example.test");
    await form.getByRole("textbox", { name: "Phone" }).fill("5550100");
    await form.getByRole("textbox", { name: "City" }).fill("Ankara");
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("button", { name: "No answer", exact: true })).toBeVisible();

    await page.goto(`${settings}/blueprint`);
    const reports = page.getByRole("navigation", { name: "Reports" });
    // A click before the page is ready to answer is lost.
    await expect(async () => {
      await page.getByRole("tab", { name: "Usage" }).click();
      await expect(reports).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    const open = async (name: string) => {
      await reports.getByRole("button", { name }).click();
      const report = page.getByRole("region", { name, exact: true }).first();
      await expect(report).toHaveAttribute("aria-busy", "false");
      return report;
    };
    const transitions = await open("Transition Occurrences");
    await expect(transitions.getByRole("row", { name: "Gather details 1 1" })).toBeVisible();
    await chosen("Period").selectOption("lastMonth");
    await expect(transitions.getByRole("row", { name: "Gather details 0 0" })).toBeVisible();
    await chosen("Period").selectOption("today");
    await expect(transitions.getByRole("row", { name: "Gather details 1 1" })).toBeVisible();
    const durations = await open("Duration of States");
    await expect(durations.getByRole("link", { name: "Kaya" })).toHaveCount(2);
    const now = await open("Active Records in a Blueprint");
    await expect(now.getByRole("combobox", { name: "Period" })).toHaveCount(0);
    await expectNoA11yViolations(page, { include: ["main"] });
    await now.getByRole("link", { name: "Kaya" }).click();
    await expect(page).toHaveURL(new RegExp(`/tab/Leads/${id}`));
  });

  await test.step("reviews", async () => {
    await page.goto(`${settings}/review-processes/reasons`);
    const reason = page.getByRole("textbox", { name: "Name of reason 4" });
    // A click before the page is ready to answer is lost.
    await expect(async () => {
      if (!(await reason.isVisible()))
        await page.getByRole("button", { name: "Add reason" }).click();
      await expect(reason).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await reason.fill("No stamp");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("The reasons were saved.")).toBeVisible();
    await expectNoA11yViolations(page, { include: ["main"] });
    await page.goto(`${settings}/review-processes/new`);
    await page.getByLabel("Process name").fill("Check deals");
    await page.getByRole("checkbox", { name: "Amount", exact: true }).check();
    await page.getByRole("checkbox", { name: /Test User/ }).check();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("link", { name: "Check deals", exact: true })).toBeVisible();
    const account = await createRecord(page, slug, "Accounts", { Account_Name: "Steel" });
    await createRecord(page, slug, "Deals", {
      Account_Name: { id: account },
      ...{ Deal_Name: "Bridge", Amount: 100, Stage: "Qualification", Closing_Date: "2027-01-31" },
    });
    await page.goto(`/crm/${slug}/tab/Approvals`);
    await page
      .getByRole("button", { name: /Bridge/ })
      .first()
      .click();
    await page.getByRole("button", { name: "Reject", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Reject Request" });
    await dialog.getByRole("checkbox", { name: "Amount" }).check();
    await dialog.getByRole("checkbox", { name: "Data does not match" }).check();
    await dialog.getByRole("checkbox", { name: "No stamp" }).check();
    await expectNoA11yViolations(page, { include: ["[role=dialog]"] });
    await dialog.getByRole("textbox").fill("Too low");
    await dialog.getByRole("button", { name: "Reject", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await page.goto(`${settings}/review-processes`);
    await page.getByRole("link", { name: "Rejection Reasons", exact: true }).click();
    await page.getByRole("textbox", { name: "Name of reason 4" }).fill("Stamp missing");
    await page.getByRole("switch", { name: "Stamp missing is open" }).press("Space");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("The reasons were saved.")).toBeVisible();
    await page.getByRole("link", { name: "Analysis", exact: true }).click();
    await expect(
      page.getByRole("row", { name: "Rejected, waits for a correction 1" }),
    ).toBeVisible();
    await expect(page.getByRole("row", { name: "Deals Amount 0 1" })).toBeVisible();
    await expect(page.getByRole("row", { name: "Data does not match 1" })).toBeVisible();
    await expect(
      page.getByRole("row", { name: "Stamp missing (closed) Earlier name: No stamp 1" }),
    ).toBeVisible();
    await expectNoA11yViolations(page, { include: ["main"] });
    await chosen("Review process").selectOption({ label: "Check deals" });
    await expect(page).toHaveURL(/process=/);
    await expect(page.getByRole("row", { name: /^Check deals Deals/ })).toBeVisible();
  });

  await test.step("functions", async () => {
    await page.goto(`${settings}/functions`);
    await page.getByRole("button", { name: "Create Function" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name", { exact: true }).fill("Count");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page).toHaveURL(/\/settings\/functions\/[0-9a-f-]{36}$/);
    const result = page.getByRole("region", { name: "Result", exact: true });
    for (const [code, text] of [
      ["return 42;", "42"],
      ['throw new Error("no");', "no"],
    ] as const) {
      await page.getByLabel("Code of the function").fill(code);
      await page.getByRole("button", { name: "Run", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Run", exact: true }).click();
      await expect(result.getByText(text).first()).toBeVisible();
    }
    await page.goto(`${settings}/functions`);
    await page.getByRole("link", { name: "Analysis", exact: true }).click();
    await expect(page.getByRole("row", { name: "Standalone 2 1 1" })).toBeVisible();
    await expect(page.getByRole("img", { name: /^2 calls between/ })).toBeVisible();
    await expectNoA11yViolations(page, { include: ["main"] });
    await chosen("Period").selectOption("last30");
    await expect(page).toHaveURL(/period=last30/);
    await expect(page.getByRole("row", { name: "Standalone 2 1 1" })).toBeVisible();
  });
});
