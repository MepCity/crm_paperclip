import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { RemoveSecondFactorButton } from "./remove-second-factor-button";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

test("asks first, shows a refusal, and closes once it is done", async () => {
  const user = userEvent.setup();
  const action = vi
    .fn()
    .mockResolvedValueOnce({ status: "error", message: "Not allowed." })
    .mockResolvedValueOnce({ status: "success" });
  render(<RemoveSecondFactorButton userId="bea" name="Bea Member" action={action} />);
  await user.click(screen.getByRole("button", { name: /Bea Member/ }));
  const dialog = screen.getByRole("alertdialog");
  expect(action).not.toHaveBeenCalled();
  expect(dialog.textContent).toContain("Bea Member");
  const confirm = within(dialog).getAllByRole("button").at(-1) as HTMLElement;
  await user.click(confirm);
  expect(await within(dialog).findByText("Not allowed.")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe("Not allowed.");
  await user.click(confirm);
  expect(action).toHaveBeenCalledWith("bea");
  expect(action).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

test("speaks Turkish", async () => {
  render(
    <LanguageProvider language="tr">
      <RemoveSecondFactorButton userId="ayse" name="Ayşe Yılmaz" action={vi.fn()} />
    </LanguageProvider>,
  );
  expect(
    screen.getByRole("button", { name: "İki adımlı oturum açmayı kapat: Ayşe Yılmaz" }),
  ).toBeTruthy();
});
