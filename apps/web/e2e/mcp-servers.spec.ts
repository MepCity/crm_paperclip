import mcp from "../messages/en/mcp.json" with { type: "json" };
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("creates and manages a server and rotates its address", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const settings = `/crm/${org.slug}/settings/mcp`;
  const name = "Record tools";
  await page.goto(settings);
  await expect(page.getByRole("heading", { name: mcp.title })).toBeVisible();
  await page.getByRole("button", { name: "Create Server" }).click();
  const create = page.getByRole("dialog", { name: "Create Server" });
  await create.getByRole("textbox", { name: "Server Name" }).fill(name);
  await create.getByRole("textbox", { name: "Description" }).fill("Record lookup");
  await create.getByRole("button", { name: "Select Tools" }).click();
  await create.getByRole("searchbox", { name: "Search tools" }).fill("getModules");
  await create.getByRole("checkbox", { name: "getModules" }).press("Space");
  await expect(create.getByText("1 tool selected")).toBeVisible();
  await create.getByRole("button", { name: "Save", exact: true }).click();

  const detail = page.getByRole("dialog", { name, exact: true });
  await expect(detail.getByText("Record lookup")).toBeVisible();
  const address = detail.locator("code");
  const initial = await address.innerText();
  expect(initial).toMatch(/\/custom_[\w-]{43}$/);
  await detail.getByRole("tab", { name: "Tools", exact: true }).click();
  await expect(detail.getByText("getModules", { exact: true })).toBeVisible();
  await detail.getByRole("button", { name: "Manage", exact: true }).click();
  const manage = page.getByRole("dialog", { name: "Manage" });
  await manage.getByRole("searchbox", { name: "Search tools" }).fill("getFields");
  await manage.getByRole("checkbox", { name: "getFields", exact: true }).press("Space");
  await manage.getByRole("button", { name: "Save", exact: true }).click();
  await expect(detail.getByText("getFields", { exact: true })).toBeVisible();

  await detail.getByRole("tab", { name: "Logs" }).click();
  await expect(detail.getByText("No calls found.")).toBeVisible();
  await detail.getByRole("tab", { name: "Overview" }).click();
  await detail.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Regenerate Server URL" }).click();
  const rotate = page.getByRole("alertdialog");
  await expect(rotate.getByText(/old address will stop working/)).toBeVisible();
  await rotate.getByRole("button", { name: "Confirm" }).click();
  await expect(address).not.toHaveText(initial);
  expect((await page.request.post(initial)).status()).toBe(404);

  await page.goto(`/crm/${org.slug}/tab/mcp`);
  await expect(page.getByRole("listitem", { name })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create Server" })).toHaveCount(0);
  await page.goto(settings);
  await page.getByRole("button", { name, exact: true }).click();
  await detail.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
});
