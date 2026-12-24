import { expectNoA11yViolations } from "./support/a11y";
import { AUTH_NAVIGATION_TIMEOUT_MS, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("a signal raised over the API reaches the bell and the record of its contact", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const request = async (path: string, data: object) => {
    const answer = await page.request.post(path, {
      headers: { "X-CRM-ORG": slug, Origin: new URL(page.url()).origin },
      data,
    });
    expect(answer.ok(), await answer.text()).toBe(true);
    return answer.json();
  };

  await page.goto(`/crm/${slug}/settings/sales-signals`, { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
  const settings = page.getByRole("region", { name: "Signals Settings" });
  await expect(settings.getByText("Not available").first()).toBeVisible();
  await expectNoA11yViolations(page, { include: ['section[aria-label="Signals Settings"]'] });
  await page.getByRole("button", { name: "Create New Signal" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Label").fill("Order placed");
  await dialog.getByLabel("Service").fill("Shop");
  await expectNoA11yViolations(page, { include: ["[role=dialog]"] });
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(settings.getByText("shop.order_placed")).toBeVisible();

  const made = await request("/crm/v2.2/Contacts", { data: [{ Last_Name: "Lovelace" }] });
  const { id } = made.data[0].details;
  await request("/crm/v2.2/signals/notifications", {
    signals: [
      {
        signal_namespace: "shop.order_placed",
        id,
        subject: "New order",
        message: "*Three* items",
        actions: [
          {
            type: "link",
            open_in: "tab",
            display_name: "Open order",
            url: "https://example.com/1",
          },
        ],
      },
    ],
  });

  // The worker delivers within seconds; the page asks again when it is opened.
  await expect(async () => {
    await page.reload();
    await expect(page.getByTestId("notification-badge")).toHaveText("1", { timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
  await page.getByRole("button", { name: "Notifications" }).click();
  const bell = page.getByRole("dialog");
  await bell.getByRole("button", { name: "Signals", exact: true }).click();
  await expect(bell.getByRole("link", { name: "Open order" })).toBeVisible();
  await expectNoA11yViolations(page, { include: ["[role=dialog]"] });
  await bell.getByRole("button", { name: /^Order placed/ }).click();

  await expect(page).toHaveURL(new RegExp(`/tab/Contacts/${id}`));
  await page.getByRole("tab", { name: "Timeline" }).click();
  await page.getByRole("tab", { name: "Interactions" }).click();
  const timeline = page.getByRole("region", { name: "Timeline" });
  await expect(timeline.getByText("New order")).toBeVisible();
  await expectNoA11yViolations(page, { include: ["[data-timeline-surface]"] });

  await page.goto(`/crm/${slug}/settings/sales-signals`);
  await page.getByRole("button", { name: "More actions for Order placed" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(settings.getByText("shop.order_placed")).toBeHidden();
  await expect(page.getByTestId("notification-badge")).toBeHidden();
});
