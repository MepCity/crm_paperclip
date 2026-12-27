import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { CopyScreen } from "./copy-screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({
  cancelCopy: vi.fn(),
  checkKey: vi.fn(),
  makeKey: vi.fn(),
  receiveCopy: vi.fn(),
  sendCopy: vi.fn(),
}));

afterEach(cleanup);

it("shows two illustrated entry points and keeps both transfer flows and history reachable", async () => {
  const user = userEvent.setup();
  render(
    <CopyScreen
      orgSlug="example"
      overview={{
        blockers: { modules: [], tooManyRecords: false },
        history: [],
        incoming: null,
        receipts: 0,
      }}
    />,
  );

  const copy = screen.getByRole("tabpanel", { name: "Copy Customization" });
  expect(copy.querySelectorAll('svg[width="330"][height="260"][aria-hidden="true"]')).toHaveLength(
    2,
  );

  await user.click(within(copy).getByRole("button", { name: "Send Customization" }));
  expect(within(copy).getByRole("textbox", { name: "Copy Customization Key" })).toBeTruthy();
  await user.click(within(copy).getByRole("button", { name: "Cancel" }));

  await user.click(within(copy).getByRole("button", { name: "Receive Customization" }));
  expect(
    within(copy).getByRole("button", { name: "Generate Copy Customization Key" }),
  ).toBeTruthy();
  await user.click(screen.getByRole("tab", { name: "Copy Customization History" }));
  expect(screen.getByText("No customization copy history found")).toBeTruthy();
});
