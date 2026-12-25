import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  readTagCatalogueAction,
  removeRecordTagsAction,
  saveRecordTagsAction,
} from "@/app/crm/[orgSlug]/tags/actions";
import { LanguageProvider } from "@/i18n/client-provider";
import { RemoveTagsDialog, SelectionTagsDialog } from "./selection-tags-dialog";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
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

function setup(module: string, language: "en" | "tr" = "en") {
  const onOpenChange = vi.fn();
  const onSuccess = vi.fn();
  render(
    <LanguageProvider language={language}>
      <SelectionTagsDialog
        orgSlug="synthetic"
        module={module}
        recordIds={["r1", "r2"]}
        onOpenChange={onOpenChange}
        onSuccess={onSuccess}
      />
    </LanguageProvider>,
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

it("opens a separate warning dialog when no tag is chosen, keeps state on close, and saves overwrite", async () => {
  vi.mocked(saveRecordTagsAction).mockResolvedValue({ status: "success", tags: [], catalogue: [] });
  const { user, onOpenChange, onSuccess } = setup("Leads");
  const overwrite = screen.getByRole<HTMLInputElement>("checkbox", {
    name: /Overwrite existing Tags/,
  });
  await user.click(overwrite);
  expect(overwrite.checked).toBe(true);

  const save = screen.getByRole("button", { name: "Save" });
  await user.click(save);
  const warning = await screen.findByRole("alertdialog", {
    name: "Please select at least one Tag",
  });
  const okButton = within(warning).getByRole("button", { name: "OK, Got it" });
  await waitFor(() => expect(document.activeElement).toBe(okButton));

  await user.click(okButton);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(overwrite.checked).toBe(true);
  await waitFor(() => expect(document.activeElement).toBe(save));

  // Escape dismisses only the warning dialog and preserves the tag dialog.
  await user.click(save);
  await screen.findByRole("alertdialog", { name: "Please select at least one Tag" });
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(overwrite.checked).toBe(true);

  await user.type(screen.getByRole("combobox", { name: "Enter Tags" }), "Alpha,Beta{Enter}");
  await user.click(save);
  await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  expect(saveRecordTagsAction).toHaveBeenLastCalledWith(
    "synthetic",
    "Leads",
    "r2",
    ["Alpha", "Beta"],
    true,
  );
});

it("speaks Turkish in the missing-tag warning dialog", async () => {
  const { user } = setup("Leads", "tr");
  await user.click(screen.getByRole("button", { name: "Kaydet" }));
  const warning = await screen.findByRole("alertdialog", {
    name: "Lütfen en az bir Etiket seçin",
  });
  await user.click(within(warning).getByRole("button", { name: "Tamam, Anladım" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
});

it("takes the chosen tags off every selected record and warns in a separate dialog when none chosen", async () => {
  vi.mocked(removeRecordTagsAction).mockResolvedValue({
    status: "success",
    tags: [],
    catalogue: [],
  });
  const user = userEvent.setup();
  const onOpenChange = vi.fn();
  const onSuccess = vi.fn();
  render(
    <LanguageProvider language="en">
      <RemoveTagsDialog
        orgSlug="synthetic"
        module="Leads"
        recordIds={["r1", "r2"]}
        tags={[
          { id: "t1", name: "Alpha" },
          { id: "t2", name: "Beta" },
        ]}
        onOpenChange={onOpenChange}
        onSuccess={onSuccess}
      />
    </LanguageProvider>,
  );
  const remove = screen.getByRole("button", { name: "Yes, Remove" });
  await user.click(remove);
  const warning = await screen.findByRole("alertdialog", {
    name: "Please select at least one Tag",
  });
  await user.click(within(warning).getByRole("button", { name: "OK, Got it" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(onOpenChange).not.toHaveBeenCalled();

  await user.type(screen.getByRole("combobox", { name: "Enter Tags" }), "bet");
  await user.click(screen.getByRole("option", { name: "Beta" }));
  await user.click(remove);
  await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  expect(vi.mocked(removeRecordTagsAction).mock.calls).toEqual([
    ["synthetic", "Leads", "r1", ["t2"]],
    ["synthetic", "Leads", "r2", ["t2"]],
  ]);
});
