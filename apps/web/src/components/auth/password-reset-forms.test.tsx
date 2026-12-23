import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";

const auth = vi.hoisted(() => ({ requestPasswordReset: vi.fn(), resetPassword: vi.fn() }));
vi.mock("@/lib/auth-client", () => auth);
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

import { ForgotPasswordForm } from "./forgot-password-form";
import { ResetPasswordForm } from "./reset-password-form";

beforeEach(() => {
  auth.requestPasswordReset.mockReset();
  auth.resetPassword.mockReset();
  window.history.replaceState(null, "", "/reset-password");
});
afterEach(cleanup);

test("asks for a link and answers the same whether or not the account exists", async () => {
  const user = userEvent.setup();
  auth.requestPasswordReset.mockResolvedValue({ ok: true });
  render(<ForgotPasswordForm />);
  await user.click(screen.getByRole("button", { name: "Send link" }));
  expect(auth.requestPasswordReset).not.toHaveBeenCalled();
  await user.type(screen.getByRole("textbox", { name: "Email" }), " a@example.test ");
  await user.click(screen.getByRole("button", { name: "Send link" }));
  expect((await screen.findByRole("status")).textContent).toMatch(/^If this email belongs to/);
  expect(auth.requestPasswordReset).toHaveBeenCalledWith("a@example.test", expect.any(Function));
  expect(screen.queryByText(/server output/)).toBeNull();
});

test("sends the token of the link once and takes it out of the address", async () => {
  const user = userEvent.setup();
  window.location.hash = "#t=token123";
  auth.resetPassword.mockResolvedValue({ ok: true });
  render(<ResetPasswordForm />);
  const password = await screen.findByLabelText("New password");
  expect(window.location.hash).toBe("");
  expect(document.body.innerHTML).not.toContain("token123");
  await user.type(password, "long-password-2");
  await user.click(screen.getByRole("button", { name: "Save password" }));
  expect(await screen.findByText(/Your password was changed/)).toBeTruthy();
  expect(auth.resetPassword).toHaveBeenCalledWith(
    { token: "token123", newPassword: "long-password-2" },
    expect.any(Function),
  );
});

test("a page without a token and a refused link both offer a new link", async () => {
  const { unmount } = render(<ResetPasswordForm />);
  expect((await screen.findByRole("alert")).textContent).toMatch(/already used/);
  expect(screen.getByRole("link", { name: "Request a new link" }).getAttribute("href")).toBe(
    "/forgot-password",
  );
  unmount();

  const user = userEvent.setup();
  window.location.hash = "#t=used";
  auth.resetPassword.mockResolvedValue({ ok: false, linkInvalid: true, message: "x" });
  render(<ResetPasswordForm />);
  await user.type(await screen.findByLabelText("New password"), "long-password-2");
  await user.click(screen.getByRole("button", { name: "Save password" }));
  expect(await screen.findByRole("link", { name: "Request a new link" })).toBeTruthy();
});
