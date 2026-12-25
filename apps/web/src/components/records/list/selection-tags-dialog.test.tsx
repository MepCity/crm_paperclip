import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  readTagCatalogueAction,
  removeRecordTagsAction,
  saveRecordTagsAction,
} from "@/app/crm/[orgSlug]/tags/actions";
import { RemoveTagsDialog, SelectionTagsDialog } from "./selection-tags-dialog";

vi.mock("@/app/crm/[orgSlug]/tags/actions", () => ({
  readTagCatalogueAction: vi.fn(),
  removeRecordTagsAction: vi.fn(),
  saveRecordTagsAction: vi.fn(),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(readTagCatalogueAction).mockResolvedValue({
    status: "success",
    tags: [],
    capacity: 100,
    canManage: true,
  });
});
afterEach(cleanup);

function setup(module: string) {
  const onOpenChange = vi.fn();
  const onSuccess = vi.fn();
  render(
    <SelectionTagsDialog
      orgSlug="synthetic"
      module={module}
      recordIds={["r1", "r2"]}
      onOpenChange={onOpenChange}
      onSuccess={onSuccess}
    />,
  );
  return { user: userEvent.setup(), onOpenChange, onSuccess };
}

it.each(["Solutions", "Cases"])("saves typed tag on every selected %s record", async (module) => {
  vi.mocked(saveRecordTagsAction).mockResolvedValue({ status: "success", tags: [], catalogue: [] });
  const { user, onOpenChange, onSuccess } = setup(module);
  await user.type(screen.getByRole("combobox", { name: "Enter Tags" }), "Priority{Enter}");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  expect(saveRecordTagsAction).toHaveBeenCalledTimes(2);
  expect(saveRecordTagsAction).toHaveBeenCalledWith("synthetic", module, "r1", ["Priority"], false);
  expect(saveRecordTagsAction).toHaveBeenCalledWith("synthetic", module, "r2", ["Priority"], false);
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it("shows the error and stays open when saving fails", async () => {
  vi.mocked(saveRecordTagsAction).mockResolvedValue({ status: "error", message: "Locked record." });
  const { user, onSuccess } = setup("Solutions");
  await user.type(screen.getByRole("combobox", { name: "Enter Tags" }), "Alpha{Enter}");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Locked record.");
  expect(onSuccess).not.toHaveBeenCalled();
});

it("puts the tags in the place of the present ones when that is ticked, and asks for one", async () => {
  vi.mocked(saveRecordTagsAction).mockResolvedValue({ status: "success", tags: [], catalogue: [] });
  const { user, onSuccess } = setup("Leads");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("alert").textContent).toBe("Please select at least one Tag");
  await user.type(screen.getByRole("combobox", { name: "Enter Tags" }), "Alpha,Beta{Enter}");
  await user.click(screen.getByRole("checkbox", { name: /Overwrite existing Tags/ }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  expect(saveRecordTagsAction).toHaveBeenLastCalledWith(
    "synthetic",
    "Leads",
    "r2",
    ["Alpha", "Beta"],
    true,
  );
});

it("takes the chosen tags off every selected record", async () => {
  vi.mocked(removeRecordTagsAction).mockResolvedValue({
    status: "success",
    tags: [],
    catalogue: [],
  });
  const user = userEvent.setup();
  const onSuccess = vi.fn();
  render(
    <RemoveTagsDialog
      orgSlug="synthetic"
      module="Leads"
      recordIds={["r1", "r2"]}
      tags={[
        { id: "t1", name: "Alpha" },
        { id: "t2", name: "Beta" },
      ]}
      onOpenChange={() => {}}
      onSuccess={onSuccess}
    />,
  );
  const remove = screen.getByRole("button", { name: "Yes, Remove" });
  await user.click(remove);
  expect(screen.getByRole("alert").textContent).toBe("Please select at least one Tag");
  await user.type(screen.getByRole("combobox", { name: "Enter Tags" }), "bet");
  await user.click(screen.getByRole("option", { name: "Beta" }));
  await user.click(remove);
  await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  expect(vi.mocked(removeRecordTagsAction).mock.calls).toEqual([
    ["synthetic", "Leads", "r1", ["t2"]],
    ["synthetic", "Leads", "r2", ["t2"]],
  ]);
});
