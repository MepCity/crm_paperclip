import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

// The status has to be decided before the page streams: any loading boundary above these
// routes silently turns the answers into 200.
test("module addresses redirect and unknown ones answer 404", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const status = async (path: string) => {
    const response = await page.request.get(`/crm/${org.slug}/${path}`, { maxRedirects: 0 });
    return { status: response.status(), location: response.headers().location };
  };
  for (const module of ["Leads", "Meetings", "Products"]) {
    const entry = await status(`tab/${module}`);
    expect(entry.status).toBe(307);
    expect(entry.location).toMatch(new RegExp(`/tab/${module}/custom-view/[^/]+/list$`));
    expect((await status(`tab/${module}/list`)).status).toBe(200);
    for (const missing of ["999999999", "999999999/edit", "custom-view/unknown/list"])
      expect((await status(`tab/${module}/${missing}`)).status, missing).toBe(404);
  }
  for (const missing of ["unknown", "tab/Unknown", "tab/Unknown/list", "settings/unknown"])
    expect((await status(missing)).status, missing).toBe(404);
  const unknownId = "00000000-0000-4000-8000-000000000000";
  for (const section of [
    "roles",
    "profiles",
    "review-processes",
    "cadences",
    "webforms",
    "workflow-rules",
    "assignment-rules",
    "connected-workflow",
    "circuits",
    "circuits/runs",
    "actions",
    "commandcenter/journey-builder",
  ])
    for (const id of ["nope", unknownId]) {
      const missing = `settings/${section}/${id}`;
      expect((await status(missing)).status, missing).toBe(404);
    }
  expect((await status("tab/Visits/nope")).status).toBe(404);
});
