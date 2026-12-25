import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import {
  countTagRecordsAction,
  mutateTagCatalogueAction,
  readTagCatalogueAction,
} from "@/app/crm/[orgSlug]/tags/actions";
import { clearToasts, ToastProvider } from "@/components/ui/toast";
import { render } from "@/test/render";
import { ManageTagsClient } from "./manage-tags-client";

vi.mock("@/app/crm/[orgSlug]/tags/actions", () => ({
  readTagCatalogueAction: vi.fn(),
  mutateTagCatalogueAction: vi.fn(),
  countTagRecordsAction: vi.fn(),
}));

afterEach(() => {
  clearToasts();
  cleanup();
  vi.resetAllMocks();
});

function renderClient(module = "Contacts") {
  return render(
    <ToastProvider>
      <ManageTagsClient orgSlug="synthetic" module={module} moduleName={module} onBack={vi.fn()} />
    </ToastProvider>,
  );
}

test("loads catalogue, creates multiple tags, recolours, counts, renames inline, and deletes", async () => {
  const tag = {
    id: "tag-1",
    module: "Contacts",
    name: "Example",
    color: "#969696",
    createdBy: "actor",
    modifiedBy: "actor",
    modifiedByName: "Sample Editor",
    createdAt: "2026-10-17T10:00:00Z",
    modifiedAt: "2026-10-17T10:00:00Z",
  };
  vi.mocked(readTagCatalogueAction).mockResolvedValue({
    status: "success",
    tags: [],
    capacity: 100,
    canManage: true,
  });
  vi.mocked(mutateTagCatalogueAction)
    .mockResolvedValueOnce({
      status: "success",
      tags: [tag],
      capacity: 100,
      canManage: true,
    })
    .mockResolvedValueOnce({
      status: "success",
      tags: [{ ...tag, color: "#f17574" }],
      capacity: 100,
      canManage: true,
    })
    .mockResolvedValueOnce({
      status: "success",
      tags: [{ ...tag, color: "#f17574", name: "Renamed" }],
      capacity: 100,
      canManage: true,
    })
    .mockResolvedValueOnce({
      status: "success",
      tags: [],
      capacity: 100,
      canManage: true,
    });
  vi.mocked(countTagRecordsAction).mockResolvedValue({ status: "success", count: 4 });

  renderClient("Contacts");
  const user = userEvent.setup();

  // Multi-add dialog
  await user.click(await screen.findByRole("button", { name: "New Tag" }));
  await user.type(screen.getByPlaceholderText("Enter Tags"), "Example");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Tags used : 1 / 100")).toBeTruthy();
  expect(mutateTagCatalogueAction).toHaveBeenCalledWith("synthetic", "Contacts", {
    kind: "createMany",
    names: ["Example"],
  });

  // Recolour
  await user.click(screen.getByRole("button", { name: "Change colour for tag Example" }));
  await user.click(screen.getByRole("button", { name: "Choose colour #f17574" }));
  expect(mutateTagCatalogueAction).toHaveBeenCalledWith("synthetic", "Contacts", {
    kind: "recolor",
    id: "tag-1",
    color: "#f17574",
  });

  // Count badge
  await user.click(screen.getByRole("button", { name: "Show record count for tag Example" }));
  expect(countTagRecordsAction).toHaveBeenCalledWith("synthetic", "Contacts", "tag-1");
  expect(await screen.findByRole("button", { name: "4 records for tag Example" })).toBeTruthy();

  // Inline rename
  await user.click(screen.getByRole("button", { name: "Rename tag Example" }));
  const renameInput = screen.getByRole("textbox", { name: "Tag Name" });
  await user.clear(renameInput);
  await user.type(renameInput, "Renamed{Enter}");
  expect(mutateTagCatalogueAction).toHaveBeenCalledWith("synthetic", "Contacts", {
    kind: "rename",
    id: "tag-1",
    name: "Renamed",
  });

  // Delete confirmation
  await user.click(await screen.findByRole("button", { name: "Delete tag Renamed" }));
  await user.click(screen.getByRole("button", { name: "Yes, delete" }));
  expect(mutateTagCatalogueAction).toHaveBeenCalledWith("synthetic", "Contacts", {
    kind: "delete",
    id: "tag-1",
  });
  expect(await screen.findByText("Tags used : 0 / 100")).toBeTruthy();
});

test("renders service failure without a misleading empty success", async () => {
  vi.mocked(readTagCatalogueAction).mockResolvedValue({ status: "error", message: "Unavailable" });
  renderClient("Leads");
  expect((await screen.findByRole("alert")).textContent).toBe("Unavailable");
  expect(screen.queryByRole("button", { name: "New Tag" })).toBeNull();
});

test("keeps creation dialog open and displays service validation errors", async () => {
  vi.mocked(readTagCatalogueAction).mockResolvedValue({
    status: "success",
    tags: [],
    capacity: 100,
    canManage: true,
  });
  vi.mocked(mutateTagCatalogueAction).mockResolvedValue({
    status: "error",
    message: "Invalid",
    fieldErrors: { name: ["A tag with this name already exists."] },
  });
  renderClient("Leads");
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "New Tag" }));
  await user.type(screen.getByPlaceholderText("Enter Tags"), "Existing");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "A tag with this name already exists.",
  );
  expect(screen.getByPlaceholderText("Enter Tags")).toBeTruthy();
});

test("uses the service management capability to hide creation", async () => {
  vi.mocked(readTagCatalogueAction).mockResolvedValue({
    status: "success",
    tags: [],
    capacity: 100,
    canManage: false,
  });
  renderClient("Leads");
  await screen.findByText(/There are currently no available Tags/);
  expect(screen.queryByRole("button", { name: "New Tag" })).toBeNull();
});

test.each(["Cases", "Solutions"])(
  "shows an empty %s catalogue and a load failure",
  async (module) => {
    vi.mocked(readTagCatalogueAction).mockResolvedValueOnce({
      status: "success",
      tags: [],
      capacity: 100,
      canManage: true,
    });
    renderClient(module);
    expect(await screen.findByText("Tags used : 0 / 100")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New Tag" })).toBeTruthy();
    cleanup();
    vi.mocked(readTagCatalogueAction).mockResolvedValueOnce({
      status: "error",
      message: "Unavailable",
    });
    renderClient(module);
    expect((await screen.findByRole("alert")).textContent).toBe("Unavailable");
  },
);
