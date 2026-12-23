import { totpAt, totpStep } from "../../../packages/core/src/security/totp";
import { expectNoA11yViolations } from "./support/a11y";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, ignoreFailedResponses, test } from "./support/test";

test("a policy asks for a second step, and a code cannot be used twice", async ({
  page,
  pageErrors,
}) => {
  test.setTimeout(180_000);
  const user = await signUpNewUser(page);
  const org = await createOrganization(page);
  const settings = `/crm/${org.slug}/settings`;
  await page.goto(`${settings}/security-policies`);
  await page.getByRole("button", { name: "Edit Default policy" }).click();
  const part = (name: string) =>
    page.getByRole("switch", { name: `${name}: Set in this policy` }).press("Space");
  const save = page.getByRole("button", { name: "Save", exact: true });

  // This server is not behind a proxy, so nobody's address is known.
  await part("Allowed addresses");
  await page.getByLabel("One entry per line").fill("192.0.2.0/24");
  await save.click();
  await expect(page.getByRole("listitem").getByText(/TRUST_PROXY/)).toBeVisible();
  await part("Allowed addresses");
  await part("Two-step sign-in");
  await part("Sessions");
  await page.getByLabel(/Signed out after/).fill("60");
  await expectNoA11yViolations(page, { include: ['section[aria-label="Default policy"]'] });
  await save.click();
  await expect(page).toHaveURL(/\/account\/security\?next=/);

  await page.getByRole("button", { name: "Set up" }).click();
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Set up" }).click();
  await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
  await expectNoA11yViolations(page);
  const key = (await page.getByTestId("second-factor-key").innerText()).replace(/\s/g, "");
  const code = totpAt(key, totpStep(new Date()));
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Turn on" }).click();
  const codes = page.getByTestId("recovery-codes").getByRole("listitem");
  await expect(codes).toHaveCount(10);
  const recovery = await codes.first().innerText();
  await page.getByRole("button", { name: "I have saved them" }).click();
  await page.getByRole("link", { name: "Continue to the CRM" }).click();
  await expect(page).toHaveURL(new RegExp(`/crm/${org.slug}`));

  await page.context().clearCookies();
  await page.goto(`/sign-in?next=${encodeURIComponent(`${settings}/trusted-domain`)}`);
  const signIn = page.getByRole("button", { name: "Sign in", exact: true });
  await page.getByRole("textbox", { name: "Email" }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await signIn.click();
  await page.getByLabel("Code", { exact: true }).fill(code);
  await signIn.click();
  await expect(page.getByRole("alert").filter({ hasText: "used already" })).toBeVisible();
  await page.getByLabel("Code", { exact: true }).fill(recovery);
  await signIn.click();
  ignoreFailedResponses(pageErrors, [401]);

  await page.getByRole("button", { name: "New Trusted Domain" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name *").fill("Cargo");
  await dialog.getByLabel("Domain *").fill("https://API.example.com/");
  await expectNoA11yViolations(page, { include: ["[role=dialog]"] });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("api.example.com", { exact: true })).toBeVisible();
  await page.goto(`${settings}/support-access`);
  await expect(page.getByText("Off. Nobody from outside has access.")).toBeVisible();
  await expectNoA11yViolations(page, { include: ['section[aria-label="Support Access"]'] });
});
