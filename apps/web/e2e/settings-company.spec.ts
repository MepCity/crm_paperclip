import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("Company Details opens from settings with read-only controls and menu destinations", async ({
  page,
}) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings`);
  const main = page.locator("#main-content");
  const settingsNav = page.getByRole("navigation", { name: "Settings navigation" });
  await expect(
    settingsNav.getByRole("link", { name: "Personal Settings", exact: true }),
  ).toHaveAttribute("href", `/crm/${org.slug}/settings/personal-settings`);
  await expect(settingsNav.getByRole("link", { name: "Currencies", exact: true })).toHaveAttribute(
    "href",
    `/crm/${org.slug}/settings/currencies`,
  );
  for (const [name, path] of [
    ["Personal Settings", "personal-settings"],
    ["Company Details", "company-details"],
    ["Currencies", "currencies"],
    ["Email", "email-configuration"],
  ]) {
    const card = main
      .getByRole("heading", { name: name === "Email" ? "Channels" : "General", exact: true })
      .locator("..");
    await expect(card.getByRole("link", { name, exact: true })).toHaveAttribute(
      "href",
      `/crm/${org.slug}/settings/${path}`,
    );
  }
  await settingsNav.getByRole("link", { name: "Company Details", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/crm/${org.slug}/settings/company-details$`));
  await expect(main.getByRole("heading", { name: org.name })).toBeVisible();
  await expect(main.getByText("Time Zone", { exact: true })).toBeVisible();
  await expect(main.getByText("(GMT +3:00) Europe/Istanbul")).toBeVisible();
  await expect(main.getByRole("heading", { name: "Team Licenses" })).toBeVisible();
  // A6-10: the organization's own details, editable by its administrator.
  await expect(main.getByRole("button", { name: "Edit organization details" })).toBeEnabled();
  for (const name of ["Edit access URL", "Get Team User License"]) {
    await expect(main.getByRole("button", { name })).toBeDisabled();
  }
  await expect(main.getByRole("button", { name: "Edit time zone" })).toBeEnabled();
  await expect(main.getByRole("textbox")).toHaveCount(0);
  await expect(
    main
      .getByRole("navigation", { name: "Company settings" })
      .getByRole("link", { name: "Currencies" }),
  ).toHaveAttribute("href", `/crm/${org.slug}/settings/currencies`);
  await page.reload();
  await expect(main.getByRole("heading", { name: org.name })).toBeVisible();
});
