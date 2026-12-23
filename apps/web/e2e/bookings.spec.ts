import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { moduleListDefaultPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { expect, ignoreFailedResponses, test } from "./support/test";

const field = (page: Page, name: string) => page.locator(`[data-form-field="${name}"]`);

test("a service is booked once per member and time, moved with a reason and cancelled", async ({
  page,
  pageErrors,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1470, height: 835 });
  await signUpNewUser(page);
  const org = await createOrganization(page);

  await page.goto(moduleListDefaultPath(org.slug, "Services"));
  await page.getByRole("link", { name: "Create Service", exact: true }).click();
  await field(page, "Service_Name").locator("input").fill("ZZ e2e Fitting");
  await field(page, "Members").locator("button").first().click();
  await page.getByRole("option").first().click();
  await page.keyboard.press("Escape");
  await field(page, "Price").locator("input").fill("1250,5");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/tab\/Services\/\d+$/, { timeout: 60_000 });

  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Book Appointment" }).first().click();
  await field(page, "Appointment_For").locator("input").last().fill("Contact 001");
  await page.getByRole("option").first().click();
  await field(page, "Appointment_Name").locator("input").fill("ZZ e2e Visit");
  // A Monday far from the demo appointments.
  await field(page, "Appointment_Start_Time").locator("input").first().fill("02.12.2030");
  await page.keyboard.press("Tab");
  await dialog.getByRole("button", { name: /^10:00/ }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: 60_000 });

  await page.getByRole("link", { name: "ZZ e2e Visit" }).first().click();
  await expect(page).toHaveURL(/\/tab\/Appointments\/\d+$/, { timeout: 60_000 });

  // The same member at the same time: one clear refusal, from the server.
  const id = page.url().match(/\d+$/)?.[0];
  const headers = { "X-CRM-ORG": org.slug, Origin: new URL(page.url()).origin };
  const read = async () =>
    (await (await page.request.get(`/crm/v2.2/Appointments__s/${id}`, { headers })).json()).data[0];
  const booked = await read();
  const again = await page.request.post("/crm/v2.2/Appointments__s", {
    headers,
    data: {
      data: [
        {
          Appointment_For: booked.Appointment_For,
          Service_Name: { id: booked.Service_Name.id },
          Appointment_Start_Time: booked.Appointment_Start_Time,
        },
      ],
    },
  });
  expect(again.status(), await again.text()).toBe(400);

  await page.getByRole("button", { name: "Reschedule", exact: true }).click();
  const move = dialog.getByRole("button", { name: "Reschedule", exact: true });
  await dialog.getByRole("button", { name: /^11:00/ }).click();
  // Refused without a reason and a note.
  await move.click();
  await expect(dialog.getByText("This field is required.").first()).toBeVisible();
  ignoreFailedResponses(pageErrors, [400]);
  await dialog.getByText("By Customer").click();
  await dialog.locator("textarea").fill("Asked for a later time");
  await move.click();
  await expect(dialog).toHaveCount(0, { timeout: 60_000 });
  await page.reload();
  await expect(page.getByText("Asked for a later time").first()).toBeVisible();
  expect((await read()).Rescheduled_Count).toBe(1);

  await page.getByRole("button", { name: "Cancel Appointment", exact: true }).first().click();
  await dialog.getByText("By Team").click();
  await dialog.locator("textarea").fill("Closed that day");
  await dialog.getByRole("button", { name: "Cancel Appointment", exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: 60_000 });
  await expect.poll(async () => (await read()).Status).toBe("Cancelled");
  await expect(page.getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);
});
