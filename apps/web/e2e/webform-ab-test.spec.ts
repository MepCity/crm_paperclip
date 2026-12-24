import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("an embedded form is tested against a variant and the winner is measured", async ({
  page,
  browser,
  pageErrors,
}) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const origin = new URL(page.url()).origin;
  const api = async (method: "POST" | "PUT", path: string, data?: unknown) => {
    const response = await page.request.fetch(`/crm/v2.1/settings/webforms${path}`, {
      method,
      headers: { "X-CRM-ORG": org.slug, Origin: origin },
      ...(data === undefined ? {} : { data }),
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const field = (fieldApiName: string, label: string, required: boolean) => ({
    fieldApiName,
    label,
    required,
    hidden: false,
    helpText: "",
  });
  const { webform } = await api("POST", "", { name: "Quote request", module: "Leads" });
  await api("PUT", `/${webform.id}`, {
    fields: [
      field("Last_Name", "Last Name", true),
      field("Company", "Company", true),
      field("Email", "Email", false),
    ],
  });
  await api("POST", `/${webform.id}/actions/publish`);
  const { publicKey } = await api("POST", `/${webform.id}/actions/regenerate_key`);

  // Made in the interface, from the form's row to the running test.
  await page.goto(`/crm/${org.slug}/settings/webforms`);
  await page.getByRole("tab", { name: "A/B Testing" }).click();
  await page.getByRole("button", { name: "Create A/B test" }).click();
  await page.getByLabel("Test name").fill("Shorter form");
  await page.getByRole("button", { name: /Original form/ }).click();
  await page.getByRole("option", { name: "Quote request" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: "Shorter form" })).toBeVisible();
  await page.getByRole("button", { name: "Remove Email" }).click();
  await page.getByLabel("Button Label").fill("Get my quote");
  await expect(page.getByText("Email removed", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Preview of Variant 1" }).click();
  await expect(
    page.frameLocator("iframe").getByRole("button", { name: "Get my quote" }),
  ).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  // The trace recorder puts a script into every frame and this one runs none; the page itself has
  // no script (ab-visit.int.test.ts).
  const recorder = "Blocked script execution in 'about:srcdoc'";
  pageErrors.splice(
    0,
    pageErrors.length,
    ...pageErrors.filter((error) => !error.startsWith(recorder)),
  );
  await page.getByRole("button", { name: "Start test" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Start test" }).click();
  await expect(page.getByText("Running", { exact: true })).toBeVisible();

  // Another site that shows the form, as its owner would paste it.
  const site = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(
      `<!doctype html><title>Shop</title><iframe src="${origin}/f/${publicKey}" width="600" height="700"></iframe>`,
    );
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
  const shop = `http://localhost:${(site.address() as AddressInfo).port}/`;
  const seen = { "Get my quote": 0, other: 0 };
  try {
    for (let visitor = 0; visitor < 30 && !(seen["Get my quote"] && seen.other); visitor += 1) {
      const context = await browser.newContext();
      const tab = await context.newPage();
      const counted = () => tab.waitForResponse((response) => response.url().endsWith("/seen"));
      const label = async () => {
        const told = counted();
        await tab.goto(shop);
        await told;
        return (await tab.frameLocator("iframe").locator(".submit-btn").innerText()).trim();
      };
      const first = await label();
      // A reload shows the same version and is not another visitor.
      expect(await label()).toBe(first);
      const kind = first === "Get my quote" ? first : "other";
      seen[kind] += 1;
      if (kind === "Get my quote" && seen[kind] === 1) {
        const form = tab.frameLocator("iframe");
        await form.locator("#field-Last_Name").fill("Demir");
        await form.locator("#field-Company").fill("Demir Yapı");
        await expect(form.locator("#field-Email")).toHaveCount(0);
        await tab.waitForTimeout(2100);
        await form.getByRole("button", { name: "Get my quote" }).click();
        await expect(form.locator("#thank-you-message")).toBeVisible();
      }
      await context.close();
    }
  } finally {
    site.close();
  }
  expect(seen["Get my quote"]).toBeGreaterThan(0);
  expect(seen.other).toBeGreaterThan(0);

  await page.reload();
  const row = page.getByRole("row", { name: /^Variant 1/ });
  await expect(row.getByText("Leading")).toBeVisible();
  await expect(row.getByRole("cell").nth(2)).toContainText(String(seen["Get my quote"]));
  await expect(row.getByRole("cell").nth(3)).toHaveText("1");
  await expect(
    page
      .getByRole("row", { name: /^Original/ })
      .getByRole("cell")
      .nth(2),
  ).toContainText(String(seen.other));
  await page.goto(`/crm/${org.slug}/tab/Leads/list`);
  await expect(page.getByText("Demir", { exact: true }).first()).toBeVisible();
});
