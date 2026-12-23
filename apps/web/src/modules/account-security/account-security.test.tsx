import type { AccountSecurity } from "@crm/core/security";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { AccountSecurityScreen } from "./account-security-screen";

const { refresh, ask } = vi.hoisted(() => ({ refresh: vi.fn(), ask: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
beforeEach(() => vi.stubGlobal("fetch", ask));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const none: AccountSecurity = {
  mustChangePassword: false,
  passwordDemands: [],
  secondFactor: null,
  secondFactorRequired: false,
};
const answers = (body: object, status = 200) =>
  ask.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
const sent = () => ask.mock.calls.map(([, init]) => JSON.parse(init.body));

test("turns the second step on: password, picture and key, code, recovery codes", async () => {
  const user = userEvent.setup();
  render(<AccountSecurityScreen security={none} next="/crm/acme" />);
  await user.click(screen.getByRole("button", { name: "Set up" }));
  const part = screen.getByRole("region", { name: "Two-step sign-in" });
  answers({ status: "error", message: "The password is wrong." }, 400);
  await user.type(within(part).getByLabelText("Password"), "wrong-password");
  await user.click(within(part).getByRole("button", { name: "Set up" }));
  expect(await within(part).findByText("The password is wrong.")).toBeTruthy();

  answers({ status: "success", secret: "ABCDEFGH", uri: "otpauth://totp/x?secret=ABCDEFGH" });
  await user.click(within(part).getByRole("button", { name: "Set up" }));
  expect(await within(part).findByRole("img")).toBeTruthy();
  expect(screen.getByTestId("second-factor-key").textContent).toBe("ABCD EFGH");
  answers({ status: "success", codes: ["aaaa-bbbb", "cccc-dddd"] });
  await user.type(within(part).getByLabelText("Code"), "123456");
  await user.click(within(part).getByRole("button", { name: "Turn on" }));
  expect((await screen.findByTestId("recovery-codes")).textContent).toContain("aaaa-bbbb");
  expect(sent().map(({ step }) => step)).toEqual(["begin", "begin", "finish"]);
});

test("does not let somebody go on, or turn it off, while the organization asks for it", () => {
  const { rerender } = render(
    <AccountSecurityScreen security={{ ...none, secondFactorRequired: true }} next="/crm/acme" />,
  );
  expect(screen.queryByRole("link", { name: "Continue to the CRM" })).toBeNull();
  rerender(
    <AccountSecurityScreen
      security={{
        ...none,
        secondFactorRequired: true,
        secondFactor: { since: "2026-12-01T10:00:00.000Z", recoveryCodesLeft: 3 },
      }}
      next="/crm/acme"
    />,
  );
  expect(screen.getByRole("link", { name: "Continue to the CRM" }).getAttribute("href")).toBe(
    "/crm/acme",
  );
  expect(screen.getByRole("button", { name: "Turn off" })).toHaveProperty("disabled", true);
});

test("names what a new password needs, in Turkish", () => {
  render(
    <LanguageProvider language="tr">
      <AccountSecurityScreen
        security={{
          ...none,
          mustChangePassword: true,
          passwordDemands: [{ rule: "length", value: 14 }, { rule: "mixedCase" }],
        }}
        next="/"
      />
    </LanguageProvider>,
  );
  expect(screen.getByText("En az 14 karakter · Büyük ve küçük harf")).toBeTruthy();
});
