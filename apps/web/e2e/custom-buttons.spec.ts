import type { Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("buttons run a function and open a kiosk, and keep both from being deleted", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const settings = `/crm/${org.slug}/settings`;
  const save = page.getByRole("button", { name: "Save", exact: true });

  await page.goto(`${settings}/functions`);
  await page.getByRole("button", { name: "Create Function" }).click();
  const create = page.getByRole("dialog");
  await create.getByLabel("Name", { exact: true }).fill("Rename lead");
  await create.getByLabel("Category").selectOption("button");
  await create.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Add argument" }).click();
  await page.getByLabel("Argument name").fill("lead");
  await page.getByRole("combobox", { name: "Type" }).selectOption("record");
  await page
    .getByLabel("Code of the function")
    .fill('return "Now " + crm.update("Leads", lead.id, { Company: "Pressed Ltd" }).Company;');
  await save.click();
  await expect(page.getByText("Saved as version 2.")).toBeVisible();

  // The button on the record page hands its record to the function.
  await page.goto(`${settings}/modules/Leads/buttons/create`);
  await page.getByLabel("Button Name *").fill("Rename");
  // The drawn circle lies over the input, so a person presses the label.
  for (const answer of ["Function", "In Record", "Details"])
    await page.locator("label").filter({ hasText: answer }).click();
  await page.getByLabel("Function to run *").selectOption({ label: "Rename lead" });
  await page.getByLabel(/^Value of lead/).selectOption({ label: "The record" });
  const choose = async (name: RegExp, option: string) => {
    await page.getByRole("button", { name }).click();
    await page.getByRole("listbox").getByRole("option", { name: option }).click();
    await page.keyboard.press("Escape");
  };
  await choose(/Button Action Layout/, "Standard");
  await choose(/Select Profile/, "Administrator");
  await expectNoA11yViolations(page, { include: ["form"] });
  await save.click();
  await expect(page.getByRole("cell", { name: "Function: Rename lead" })).toBeVisible();

  await page.goto(`${settings}/kiosk`);
  await page.getByRole("button", { name: "Get Started" }).click();
  const kiosk = page.getByRole("dialog");
  await kiosk.getByLabel("Kiosk Name *").fill("Visit");
  await kiosk.getByRole("combobox").selectOption("Leads");
  await kiosk.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Add screen" }).click();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
  const kioskPage = page.url();
  const places = page.getByRole("region", { name: "Where It Opens" });
  const openPlaces = async () => {
    await page.goto(kioskPage);
    await expect(places).toBeVisible();
  };
  await openPlaces();
  await places.getByLabel("Title there").fill("Start visit");
  await places.getByRole("button", { name: "Show It There" }).click();
  await expect(places.getByText("The kiosk is shown there.")).toBeVisible();

  // It is the button of the module's settings, under the same name on both pages.
  await page.goto(`${settings}/modules/Leads/buttons`);
  await expect(page.getByRole("cell", { name: "Kiosk: Visit" })).toHaveCount(1);
  await page.getByRole("button", { name: "Edit Start visit" }).click();
  await page.getByLabel("Button Name *").fill("Begin visit");
  await save.click();
  await expect(page.getByRole("cell", { name: "Begin visit", exact: true })).toBeVisible();
  await openPlaces();
  await expect(places.getByLabel("Title there")).toHaveValue("Begin visit");

  await openNewLead(page, org.slug);
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  const answer = page.getByRole("dialog", { name: "Rename" });
  await expect(answer.getByText("Now Pressed Ltd")).toBeVisible();
  await expectNoA11yViolations(page, { include: ["[role=dialog]"] });
  await answer.getByRole("button", { name: "Close" }).click();
  await expect(page.getByText("Pressed Ltd").first()).toBeVisible();
  // The second button is behind the arrow of the first, with the way to the settings.
  await page.getByRole("button", { name: "More buttons" }).click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Rename",
    "Begin visit",
    "Create Button",
    "Manage Buttons",
  ]);
  await page.getByRole("menuitem", { name: "Begin visit" }).click();
  const visit = page.getByRole("dialog", { name: "Begin visit" });
  await visit.getByRole("button", { name: "Next" }).click();
  await visit.getByRole("button", { name: "Close" }).click();
  const record = page.url();

  // Neither can go while a button needs it.
  const confirm = page.getByRole("alertdialog").getByRole("button", { name: "Delete" });
  await page.goto(`${settings}/functions`);
  await page.getByRole("button", { name: "More actions for Rename lead" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await confirm.click();
  await expect(page.getByText(/a button or a kiosk runs this function/)).toBeVisible();
  await page.goto(`${settings}/kiosk`);
  await page.getByRole("button", { name: /^Delete/ }).click();
  await confirm.click();
  await expect(page.getByText(/This kiosk is in use: Begin visit/)).toBeVisible();

  await page.goto(`${settings}/modules/Leads/buttons`);
  for (const name of ["Rename", "Begin visit"]) {
    await page.getByRole("button", { name: `Delete ${name}` }).click();
    await confirm.click();
    await expect(page.getByRole("cell", { name, exact: true })).toHaveCount(0);
  }
  await openPlaces();
  await expect(places.getByRole("button", { name: "Show It There" })).toBeVisible();
  await page.goto(record);
  await expect(page.getByText("Pressed Ltd").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Begin visit" })).toHaveCount(0);
});

async function openNewLead(page: Page, slug: string) {
  await page.goto(`/crm/${slug}/tab/Leads/create`);
  await page.getByRole("textbox", { name: "Company", exact: true }).fill("Before Ltd");
  await page.getByRole("textbox", { name: "Last Name" }).fill("Kaya");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/tab\/Leads\/\d+/);
}

test("kiosk uploads a file, runs a waiting function, and converts a lead", async ({ page }) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const settings = `/crm/${org.slug}/settings`;
  const save = page.getByRole("button", { name: "Save", exact: true });

  // Create a standalone function that returns a deal name from the lead's company.
  await page.goto(`${settings}/functions`);
  await page.getByRole("button", { name: "Create Function" }).click();
  const createFn = page.getByRole("dialog");
  await createFn.getByLabel("Name", { exact: true }).fill("Deal label");
  await createFn.getByLabel("Category").selectOption("standalone");
  await createFn.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Add argument" }).click();
  await page.getByLabel("Argument name").fill("company");
  await page.getByLabel("Code of the function").fill('return "Deal: " + company;');
  await save.click();
  await expect(page.getByText("Saved as version 2.")).toBeVisible();

  // Build a Leads kiosk with a file input, a waiting function action, a convert action, and open record.
  await page.goto(`${settings}/kiosk`);
  await page.getByRole("button", { name: "Get Started" }).click();
  const createKiosk = page.getByRole("dialog");
  await createKiosk.getByLabel("Kiosk Name *").fill("Qualify");
  await createKiosk.getByRole("combobox").selectOption("Leads");
  await createKiosk.getByRole("button", { name: "Next" }).click();

  const panel = page.getByRole("complementary");
  await page.getByRole("button", { name: "Add screen" }).click();
  await panel.getByLabel("+ Add to the screen").selectOption("input");
  await panel.getByLabel("Type").selectOption("file");

  await page.getByRole("button", { name: "Add action" }).click();
  await panel.getByLabel("What to do").selectOption("function");
  await panel.getByLabel(/^Function/).selectOption({ label: "Deal label" });
  await panel.getByLabel(/^Value of company/).selectOption("ref");
  await panel.getByLabel("Value of company", { exact: true }).selectOption("current.Company");
  await panel.getByLabel(/Wait for completion/).check();

  await page.getByRole("button", { name: "Add action" }).click();
  await panel.getByLabel("What to do").selectOption("convert");
  await panel.getByLabel("Create a deal").check();
  await panel.getByLabel("Deal Name *: comes from").selectOption("ref");
  await panel.getByLabel("Deal Name *", { exact: true }).selectOption("function.action1");

  await page.getByRole("button", { name: "Add action" }).click();
  await panel.getByLabel("What to do").selectOption("open_record");
  await panel
    .getByRole("combobox", { name: "Record", exact: true })
    .selectOption("created.action2_deal");

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Active", { exact: true })).toBeVisible();

  // Place on Leads record page.
  await page.getByRole("button", { name: /Kiosk Information/ }).click();
  const places = page.getByRole("region", { name: "Where It Opens" });
  await places.getByLabel("Title there").fill("Qualify lead");
  await places.getByRole("button", { name: "Show It There" }).click();
  await expect(places.getByText("The kiosk is shown there.")).toBeVisible();

  // Function is listed as used by the kiosk and cannot be deleted.
  await page.goto(`${settings}/functions`);
  await page.getByRole("button", { name: "More actions for Deal label" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText(/kiosk runs this function/)).toBeVisible();

  // Run the kiosk on a new lead: upload a file, execute the function, and convert into a deal.
  await openNewLead(page, org.slug);
  await page.getByRole("button", { name: "Qualify lead" }).click();
  const dialog = page.getByRole("dialog", { name: "Qualify lead" });
  await dialog
    .locator('input[type="file"]')
    .setInputFiles({ name: "brief.txt", mimeType: "text/plain", buffer: Buffer.from("brief") });
  // The name shows at once; the download appears when the upload has finished.
  await expect(dialog.getByRole("button", { name: "Download brief.txt" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByText("Finished.")).toBeVisible();
  await expect(dialog.getByRole("link")).toBeVisible();
});
