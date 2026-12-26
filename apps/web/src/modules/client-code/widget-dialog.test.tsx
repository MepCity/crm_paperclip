import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { sendUpload } from "./upload";
import { WidgetDialog } from "./widget-dialog";

vi.mock("./upload", () => ({ sendUpload: vi.fn() }));
afterEach(cleanup);

it("saves a blueprint or wizard widget without a module and leaves two kinds disabled", async () => {
  const user = userEvent.setup();
  const saved = vi.fn();
  vi.mocked(sendUpload).mockResolvedValue({ ok: true, value: null });
  render(
    <WidgetDialog orgSlug="example" sdk="/widget-sdk/v1.js" onClose={() => {}} onSaved={saved} />,
  );
  const kind = screen.getByLabelText("Type *");
  for (const name of ["Settings", "Signals"])
    expect(screen.getByRole("option", { name })).toHaveProperty("disabled", true);
  for (const type of ["wizard", "blueprint"]) {
    await user.selectOptions(kind, type);
    expect(screen.queryByLabelText("Module *")).toBeNull();
  }
  await user.type(screen.getByLabelText("Name *"), "Transition preview");
  await user.selectOptions(screen.getByLabelText("Hosting *"), "external");
  await user.type(screen.getByLabelText("Base URL *"), "https://widget.example.test/");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(vi.mocked(sendUpload).mock.calls[0]?.[2]).toMatchObject({
    type: "blueprint",
    module: null,
  });
});
