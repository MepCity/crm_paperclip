import type { Page } from "@playwright/test";
import { AUTH_NAVIGATION_TIMEOUT_MS } from "./auth";
import { expect } from "./test";

/** Creates an organization through the form and lands on its home page. */
export async function createOrganization(
  page: Page,
  name?: string,
): Promise<{ name: string; slug: string }> {
  const organizationName = name ?? `Org ${crypto.randomUUID().slice(0, 8)}`;
  // Right after sign-up the browser is already on the form; a goto there would force a
  // full document load and hide the client-side redirect the tests cover.
  if (new URL(page.url()).pathname !== "/orgs/new") await page.goto("/orgs/new");
  await page.getByRole("textbox", { name: "Name" }).fill(organizationName);
  const slugField = page.getByRole("textbox", { name: "Slug" });
  await expect(slugField).not.toHaveValue("");
  const slug = await slugField.inputValue();
  await page.getByRole("button", { name: "Create organization" }).click();
  await expect(page).toHaveURL(`/crm/${slug}`, { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
  return { name: organizationName, slug };
}

/** Lets the organization write to people; a new one starts closed. No test has a mail account. */
export async function openMailSending(page: Page, slug: string) {
  const response = await page.request.patch(`/api/definitions/${slug}/organization-addresses`, {
    headers: { "X-CRM-ORG": slug, Origin: new URL(page.url()).origin },
    data: { action: "sending", mode: "open", revision: 0 },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
