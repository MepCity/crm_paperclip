import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { type ResetLinkState, ResetPasswordButton } from "./reset-password-button";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

const url = "https://crm.example.test/reset-password#t=secret";

test("nothing is created before the confirmation, and the link is gone once the dialog closes", async () => {
  const user = userEvent.setup();
  const action = vi.fn(async (): Promise<ResetLinkState> => ({ status: "success", resetUrl: url }));
  render(<ResetPasswordButton userId="bea" name="Bea Member" action={action} />);

  await user.click(screen.getByRole("button", { name: "Reset password of Bea Member" }));
  const dialog = screen.getByRole("dialog", { name: "Reset password of Bea Member" });
  expect(action).not.toHaveBeenCalled();
  // The administrator never types a password.
  expect(within(dialog).queryByRole("textbox")).toBeNull();
  await user.click(within(dialog).getByRole("button", { name: "Create link" }));
  expect(action).toHaveBeenCalledExactlyOnceWith("bea");
  expect(await within(dialog).findByText(url)).toBeTruthy();
  expect(within(dialog).getByText(/shown only once/)).toBeTruthy();
  await user.click(within(dialog).getByRole("button", { name: "Copy link" }));
  expect(await navigator.clipboard.readText()).toBe(url);
  await user.click(within(dialog).getByRole("button", { name: "Close" }));

  await user.click(screen.getByRole("button", { name: "Reset password of Bea Member" }));
  expect(screen.queryByText(url)).toBeNull();
  expect(screen.getByRole("button", { name: "Create link" })).toBeTruthy();
});

test("a refusal and a lost connection are shown, and the dialog stays usable", async () => {
  const user = userEvent.setup();
  const action = vi
    .fn<() => Promise<ResetLinkState>>()
    .mockResolvedValueOnce({ status: "error", message: "This person has more rights than you." })
    .mockRejectedValueOnce(new Error("offline"));
  render(<ResetPasswordButton userId="bea" name="Bea Member" action={action} />);
  await user.click(screen.getByRole("button", { name: "Reset password of Bea Member" }));
  await user.click(screen.getByRole("button", { name: "Create link" }));
  expect((await screen.findByRole("alert")).textContent).toContain("more rights than you");
  await user.click(screen.getByRole("button", { name: "Create link" }));
  expect(await screen.findByText("The link could not be created. Please try again.")).toBeTruthy();
});

test("the dialog speaks Turkish", async () => {
  const user = userEvent.setup();
  render(
    <LanguageProvider language="tr">
      <ResetPasswordButton userId="ayse" name="Ayşe Yılmaz" action={vi.fn()} />
    </LanguageProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Parolayı sıfırla: Ayşe Yılmaz" }));
  const dialog = screen.getByRole("dialog", { name: "Parolayı sıfırla: Ayşe Yılmaz" });
  expect(within(dialog).getByRole("button", { name: "Bağlantı oluştur" })).toBeTruthy();
  expect(dialog.textContent).toContain("yeni parolasını kendisi seçer");
});
