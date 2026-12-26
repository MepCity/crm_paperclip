import { expectNoA11yViolations } from "./support/a11y";
import { AUTH_NAVIGATION_TIMEOUT_MS, signIn, signUpNewUser } from "./support/auth";
import { expect, ignoreFailedResponses, test } from "./support/test";

test("sign up opens organization creation", async ({ page }) => {
  await signUpNewUser(page, { name: "Ada Lovelace" });
  await expect(page).toHaveURL("/orgs/new");
  await expect(page.getByRole("heading", { name: "Create an organization" })).toBeVisible();
});

test("sign out returns to sign in and home redirects there", async ({ page }) => {
  await signUpNewUser(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("a wrong password shows a general error and stays on sign in", async ({
  page,
  pageErrors,
}) => {
  const user = await signUpNewUser(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  const form = page.getByRole("form", { name: "Sign in" });
  await form
    .getByRole("textbox", { name: "Email" })
    .fill(`missing-${crypto.randomUUID()}@example.test`);
  await form.getByLabel("Password").fill("wrong-password");
  await form.getByRole("button", { name: "Sign in" }).click();
  const alert = form.getByRole("alert");
  await expect(alert).toHaveText(/Invalid email or password/);
  const unknownEmail = await alert.innerText();

  await form.getByRole("textbox", { name: "Email" }).fill(user.email);
  await form.getByLabel("Password").fill("wrong-password");
  await form.getByRole("button", { name: "Sign in" }).click();
  await expect(alert).toHaveText(unknownEmail);
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByText("wrong-password")).toHaveCount(0);
  ignoreFailedResponses(pageErrors, [401]);
});

test("the correct password opens organization creation", async ({ page }) => {
  const user = await signUpNewUser(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await signIn(page, user);
  await expect(page).toHaveURL("/orgs/new", { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
  await expect(page.getByRole("heading", { name: "Create an organization" })).toBeVisible();
});

test("signing up again with the same email shows an error", async ({ page, pageErrors }) => {
  const user = await signUpNewUser(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto("/sign-up");
  await page.getByRole("textbox", { name: "Name" }).fill(user.name);
  await page.getByRole("textbox", { name: "Email" }).fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign up" }).click();

  // One answer for every refusal: it never says that the account exists.
  await expect(
    page.getByText("An account could not be created with this email.", { exact: false }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/sign-up$/);
  ignoreFailedResponses(pageErrors, [403]);
});

test("sign in follows a safe next path", async ({ page }) => {
  const user = await signUpNewUser(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await signIn(page, user, { next: "/dev/ui" });
  await expect(page).toHaveURL("/dev/ui", { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
});

test("sign in ignores a protocol-relative next path", async ({ page }) => {
  const user = await signUpNewUser(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto("/sign-in?next=//example.org");
  await page.getByRole("textbox", { name: "Email" }).fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL("/orgs/new", { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
  expect(new URL(page.url()).hostname).toBe("127.0.0.1");
});

test("sign in ignores a next path that hides a host behind a tab", async ({ page }) => {
  const user = await signUpNewUser(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto("/sign-in?next=/%09/example.org");
  await page.getByRole("textbox", { name: "Email" }).fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL("/orgs/new", { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
  expect(new URL(page.url()).hostname).toBe("127.0.0.1");

  await page.goto("/sign-in?next=/%09/example.org");
  await expect(page).toHaveURL("/orgs/new");
  expect(new URL(page.url()).hostname).toBe("127.0.0.1");
});

test("sign in ignores a next path that resolves to a protocol-relative URL", async ({ page }) => {
  const user = await signUpNewUser(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto("/sign-in?next=/.//example.org");
  await page.getByRole("textbox", { name: "Email" }).fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL("/orgs/new", { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
  expect(new URL(page.url()).hostname).toBe("127.0.0.1");

  await page.goto("/sign-in?next=/.//example.org");
  await expect(page).toHaveURL("/orgs/new");
  expect(new URL(page.url()).hostname).toBe("127.0.0.1");
});

test("sign in ignores an absolute next URL", async ({ page }) => {
  const user = await signUpNewUser(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto("/sign-in?next=https://example.org");
  await page.getByRole("textbox", { name: "Email" }).fill(user.email);
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page).toHaveURL("/orgs/new", { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
  expect(new URL(page.url()).hostname).toBe("127.0.0.1");
});

test("a signed-in visitor is sent from sign in to organization creation", async ({ page }) => {
  await signUpNewUser(page);
  await page.goto("/sign-in");
  await expect(page).toHaveURL("/orgs/new");
});

test("auth screens have no accessibility violations", async ({ page }) => {
  await page.goto("/sign-in");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expectNoA11yViolations(page);

  await page.goto("/sign-up");
  await expect(page.getByRole("heading", { name: "Sign up" })).toBeVisible();
  await expectNoA11yViolations(page);

  await page.goto("/forgot-password");
  await expect(page.getByRole("heading", { name: "Forgot password" })).toBeVisible();
  await expectNoA11yViolations(page);

  await page.goto("/reset-password#t=test");
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await expectNoA11yViolations(page);
});

test("auth links keep the next path", async ({ page }) => {
  await page.goto("/sign-in?next=/dev/ui");
  await page.getByRole("link", { name: "Sign up" }).click();
  await expect(page).toHaveURL("/sign-up?next=%2Fdev%2Fui");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/sign-in?next=%2Fdev%2Fui");
});

test("sign up can be completed from the keyboard", async ({ page }) => {
  const email = `keys-${crypto.randomUUID()}@example.test`;
  await page.goto("/sign-up");
  // Until the scripts are ready the button is shut and the Tab key passes it by.
  await expect(page.getByRole("button", { name: "Sign up" })).toBeEnabled();
  await page.getByRole("textbox", { name: "Name" }).focus();
  await page.keyboard.type("Keyboard User");
  await page.keyboard.press("Tab");
  await page.keyboard.type(email);
  await page.keyboard.press("Tab");
  await page.keyboard.type("long-password-1");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Show password" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL("/orgs/new", { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
  await expect(page.getByRole("heading", { name: "Create an organization" })).toBeVisible();
});

test("production rejects temporary local credentials and keeps email-only sign in", async ({
  page,
}) => {
  await page.goto("/sign-in");
  await expect(page.getByText("Local development: admin / admin")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Email" })).toHaveAttribute("type", "email");
  for (const email of ["admin", "admin@mepcity.local"]) {
    const response = await page.request.post("/api/auth/sign-in/email", {
      data: { email, password: "admin" },
    });
    expect(response.ok()).toBe(false);
  }
});

test("the language picked on a signed-out page lasts, and typed text survives it", async ({
  page,
}) => {
  await page.goto("/sign-in");
  await page.getByRole("textbox", { name: "Email" }).fill("ada@example.test");
  // Before the scripts are ready the choice sends a plain form, and the page comes anew.
  await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
  await page.getByRole("button", { name: "Türkçe" }).click();
  await expect(page.getByRole("heading", { name: "Oturum aç" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "E-posta" })).toHaveValue("ada@example.test");
  await page.goto("/sign-up");
  await expect(page.getByRole("heading", { name: "Kaydol" })).toBeVisible();
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("heading", { name: "Sign up" })).toBeVisible();
});

test("only a kept sign-in leaves a cookie that outlives the browser", async ({ page, context }) => {
  const user = await signUpNewUser(page);
  const expiry = async () =>
    (await context.cookies()).find((cookie) => cookie.name.endsWith("session_token"))?.expires;
  for (const kept of [true, false]) {
    await context.clearCookies();
    await page.goto("/sign-in");
    await page.getByRole("textbox", { name: "Email" }).fill(user.email);
    await page.getByLabel("Password").fill(user.password);
    if (!kept) await page.getByText("Keep me signed in for 7 days").click();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL("/orgs/new", { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
    if (kept) expect(await expiry()).toBeGreaterThan(Date.now() / 1000 + 6 * 86_400);
    else expect(await expiry()).toBe(-1);
  }
});

test("without a mail service the forgotten password page says so and offers no form", async ({
  page,
}) => {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page.getByText("This CRM cannot send email yet", { exact: false })).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  const response = await page.request.post("/api/auth/request-password-reset", {
    headers: { Origin: new URL(page.url()).origin },
    data: { email: "ada@example.test" },
  });
  expect(response.status()).toBe(503);
});

test("signed-out pages fit a 320 px screen and stand still with reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ["/sign-in", "/sign-up", "/forgot-password"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 2 })).toBeVisible();
    expect(
      await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.getAnimations().length,
      ]),
    ).toEqual([320, 0]);
  }
});

test.describe("without scripts", () => {
  test.use({ javaScriptEnabled: false });

  test("the form cannot be sent, the password stays out of the address and the language still changes", async ({
    page,
  }) => {
    await page.goto("/sign-in");
    // Text queries skip <noscript>, so the note is addressed by its element.
    const note = page.locator("noscript p");
    await expect(note).toBeVisible();
    expect(await note.innerText()).toContain("Turn on JavaScript");
    await page.getByRole("textbox", { name: "Email" }).fill("ada@example.test");
    await page.getByLabel("Password").fill("typed-too-early");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeDisabled();
    await page.getByLabel("Password").press("Enter");
    await expect(page.getByLabel("Password")).toHaveValue("typed-too-early");
    expect(page.url()).not.toContain("typed-too-early");
    // Should a browser send it all the same, the address still stays clean.
    await expect(page.getByRole("form", { name: "Sign in" })).toHaveAttribute("method", "post");
    await page.goto("/sign-in");
    await page.getByRole("button", { name: "Türkçe" }).click();
    await expect(page.getByRole("heading", { name: "Oturum aç" })).toBeVisible();
  });
});

test("what is typed before the scripts are there is kept and can be sent", async ({ page }) => {
  // The first files of the program arrive late, as on a slow connection.
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue();
  });
  let loads = 0;
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.url().endsWith("/sign-up")) loads++;
  });
  await page.goto("/sign-up", { waitUntil: "commit" });
  const email = page.getByRole("textbox", { name: "Email" });
  const typed = `early-${crypto.randomUUID()}@example.test`;
  await page.getByRole("textbox", { name: "Name" }).fill("Ada Lovelace");
  await email.fill(typed);
  await page.getByLabel("Password").fill("long-password-1");
  const send = page.getByRole("button", { name: "Sign up" });
  await expect(send).toBeDisabled();
  await email.press("Enter");
  await expect(send).toBeEnabled({ timeout: 20_000 });
  await expect(email).toHaveValue(typed);
  expect(loads).toBe(1);
  await page.unroute("**/_next/static/**/*.js*");
  await send.click();
  await expect(page).toHaveURL("/orgs/new", { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
});
