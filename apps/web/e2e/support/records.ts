import type { Page } from "@playwright/test";
import { expect } from "./test";

/** Stores a record the test only needs to be there; returns its id. */
export async function createRecord(
  page: Page,
  slug: string,
  module: string,
  fields: Record<string, unknown>,
): Promise<string> {
  const response = await page.request.post(`/crm/v2.2/${module}`, {
    headers: { "X-CRM-ORG": slug, Origin: new URL(page.url()).origin },
    data: { data: [fields] },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data[0].details.id;
}
