import { formatDate } from "@crm/core/format";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { CatalogueTag } from "@/app/crm/[orgSlug]/tags/actions";
import { clearToasts, ToastProvider } from "@/components/ui/toast";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { ManageTagsPage, type ManageTagsPageProps } from "./manage-tags-page";
import { TAG_COLOR_PALETTE } from "./tag-colors";

afterEach(() => {
  clearToasts();
  cleanup();
});

function makeTag(overrides: Partial<CatalogueTag> = {}): CatalogueTag {
  return {
    id: "one",
    module: "Leads",
    name: "Example",
    color: "#969696",
    createdBy: "actor",
    modifiedBy: "actor",
    modifiedByName: "Sample Editor",
    createdAt: "2026-10-17T10:30:00Z",
    modifiedAt: "2026-10-17T10:30:00Z",
    ...overrides,
  };
}

function setup(overrides: Partial<ManageTagsPageProps> = {}) {
  const props: ManageTagsPageProps = {
    onBack: vi.fn(),
    onHelp: vi.fn(),
    onNewTag: vi.fn(),
    ...overrides,
  };
  const view = render(
    <ToastProvider>
      <ManageTagsPage {...props} />
    </ToastProvider>,
  );
  return { ...view, props, user: userEvent.setup() };
}

test("TAG-09–TAG-11: preserves empty state with header, back, help, and New Tag opening Add Tags dialog", async () => {
  const { user, props } = setup();

  expect(screen.getByRole("heading", { name: "Manage Tags" })).toBeTruthy();
  expect(screen.getByText("Leads")).toBeTruthy();
  expect(screen.getByText(/Tags are keywords that help you categorize your records/)).toBeTruthy();
  expect(screen.getByText("Tags used : 0 / 100")).toBeTruthy();
  expect(screen.queryByPlaceholderText("Search Tags")).toBeNull();

  expect(screen.getByRole("columnheader", { name: "Tag Color" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Tag Name" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Last Modified" })).toBeTruthy();
  expect(screen.getByText(/There are currently no available Tags/)).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Back" }));
  expect(props.onBack).toHaveBeenCalledOnce();

  await user.click(screen.getByRole("button", { name: "Help" }));
  expect(props.onHelp).toHaveBeenCalledOnce();

  await user.click(screen.getByRole("button", { name: "New Tag" }));
  expect(props.onNewTag).toHaveBeenCalledOnce();
  expect(screen.getByRole("heading", { name: "Add Tags" })).toBeTruthy();
});

test("renders populated description, Turkish-aware search filtering, and no-match message", async () => {
  const { user } = setup({
    moduleName: "Contacts",
    tags: [
      makeTag({ id: "t1", name: "İstanbul" }),
      makeTag({ id: "t2", name: "Ilgaz" }),
      makeTag({ id: "t3", name: "Priority" }),
    ],
    tagsUsed: 3,
    tagsCapacity: 100,
  });

  expect(
    screen.getByText(
      "All Tags associated with Contacts are listed below. You can rename or delete tags from the available options.",
    ),
  ).toBeTruthy();
  expect(screen.getByText("Tags used : 3 / 100")).toBeTruthy();

  const search = screen.getByPlaceholderText("Search Tags");
  await user.type(search, "istanbul");
  expect(screen.getByText("İstanbul")).toBeTruthy();
  expect(screen.queryByText("Priority")).toBeNull();

  await user.clear(search);
  await user.type(search, "ILGAZ");
  expect(screen.getByText("Ilgaz")).toBeTruthy();
  expect(screen.queryByText("İstanbul")).toBeNull();

  await user.clear(search);
  await user.type(search, "NoSuchTag");
  expect(screen.getByText("No Tags found")).toBeTruthy();
});

test("multi add turns comma and Enter into chips, includes remaining input on Save, and shows toast", async () => {
  const onCreateTags = vi.fn(async () => null);
  const { user } = setup({ tags: [makeTag()], onCreateTags });

  await user.click(screen.getByRole("button", { name: "New Tag" }));
  const dialog = screen.getByRole("dialog", { name: "Add Tags" });
  const input = within(dialog).getByPlaceholderText("Enter Tags");
  expect(within(dialog).getByText("Use commas to separate tags")).toBeTruthy();

  await user.type(input, "Alpha,");
  await user.type(input, "Beta{Enter}");
  await user.type(input, "RemoveMe,");
  await user.click(within(dialog).getByRole("button", { name: "Remove pending tag RemoveMe" }));
  await user.type(input, "Gamma");

  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(onCreateTags).toHaveBeenCalledOnce();
  expect(onCreateTags).toHaveBeenCalledWith(["Alpha", "Beta", "Gamma"]);
  expect(await screen.findByText("Tag(s) added successfully")).toBeTruthy();
});

test("validates existing names, duplicates, 50 character limit, 100 tag limit, and server errors in Add Tags dialog", async () => {
  const onCreateTags = vi.fn(async () => "Server rejected batch");
  const { user } = setup({
    tags: [makeTag({ name: "Existing" })],
    tagsUsed: 99,
    tagsCapacity: 100,
    onCreateTags,
  });

  await user.click(screen.getByRole("button", { name: "New Tag" }));
  const dialog = screen.getByRole("dialog", { name: "Add Tags" });
  const input = within(dialog).getByPlaceholderText("Enter Tags");
  const save = within(dialog).getByRole("button", { name: "Save" });

  expect(save.hasAttribute("disabled")).toBe(true);

  // Existing name
  await user.type(input, "existing");
  await user.click(save);
  expect(within(dialog).getByRole("alert").textContent).toMatch(/already exists/i);
  expect(onCreateTags).not.toHaveBeenCalled();

  // Duplicate in batch
  await user.clear(input);
  await user.type(input, "Dup,dup");
  await user.click(save);
  expect(within(dialog).getByRole("alert").textContent).toMatch(/duplicate/i);
  expect(onCreateTags).not.toHaveBeenCalled();

  // Clear pending chip and test 50-char limit
  await user.click(within(dialog).getByRole("button", { name: "Remove pending tag Dup" }));
  await user.clear(input);
  await user.type(input, "x".repeat(51));
  await user.click(save);
  expect(within(dialog).getByRole("alert").textContent).toMatch(/50/);
  expect(onCreateTags).not.toHaveBeenCalled();

  // Capacity limit (99 used, adding 2 exceeds 100)
  await user.clear(input);
  await user.type(input, "One,Two");
  await user.click(save);
  expect(within(dialog).getByRole("alert").textContent).toMatch(/100/);
  expect(onCreateTags).not.toHaveBeenCalled();

  // Server all-or-nothing error keeps dialog open
  await user.click(within(dialog).getByRole("button", { name: "Remove pending tag One" }));
  await user.click(save);
  expect(onCreateTags).toHaveBeenCalledWith(["Two"]);
  expect(within(dialog).getByRole("alert").textContent).toBe("Server rejected batch");
});

test("recolours via palette swatches and custom colour input and closes the popover", async () => {
  const onRecolorTag = vi.fn(async () => null);
  const { user } = setup({
    tags: [makeTag({ id: "t1", name: "Coloured", color: "#969696" })],
    onRecolorTag,
  });

  await user.click(screen.getByRole("button", { name: "Change colour for tag Coloured" }));
  const popover = screen.getByRole("dialog", { name: "Tag Color" });
  expect(within(popover).getByText("Sample Text")).toBeTruthy();

  // 16 swatches: no colour + 15 palette colours; current one is pressed and checked
  const swatches = within(popover)
    .getByRole("group", { name: "Tag Color" })
    .querySelectorAll("button");
  expect(swatches).toHaveLength(TAG_COLOR_PALETTE.length);
  const current = within(popover).getByRole("button", { name: "Choose colour #969696" });
  expect(current.getAttribute("aria-pressed")).toBe("true");
  expect(current.querySelector("[data-selected-check]")).toBeTruthy();

  // Pick a swatch: saves and closes popover
  await user.click(within(popover).getByRole("button", { name: "Choose colour #f17574" }));
  expect(onRecolorTag).toHaveBeenCalledWith("t1", "#f17574");
  expect(screen.queryByRole("dialog", { name: "Tag Color" })).toBeNull();

  // Pick "No Color"
  await user.click(screen.getByRole("button", { name: "Change colour for tag Coloured" }));
  await user.click(screen.getByRole("button", { name: "No Color" }));
  expect(onRecolorTag).toHaveBeenCalledWith("t1", null);

  // Pick custom colour via "More Colors"
  await user.click(screen.getByRole("button", { name: "Change colour for tag Coloured" }));
  const colorInput = screen.getByLabelText("More Colors");
  fireEvent.change(colorInput, { target: { value: "#123456" } });
  expect(onRecolorTag).toHaveBeenCalledWith("t1", "#123456");
});

test("inline rename saves on Enter, cancels on Escape, and shows errors under the input", async () => {
  const onRenameTag = vi
    .fn<(id: string, name: string) => Promise<string | null>>()
    .mockResolvedValueOnce("Already taken")
    .mockResolvedValueOnce(null);
  const { user } = setup({
    tags: [makeTag({ id: "t1", name: "Example" }), makeTag({ id: "t2", name: "Other" })],
    onRenameTag,
  });

  await user.click(screen.getByRole("button", { name: "Rename tag Example" }));
  // No modal dialog opened for rename
  expect(screen.queryByRole("dialog")).toBeNull();
  const input = screen.getByRole("textbox", { name: "Tag Name" });

  // Client validation: blank name shows error under input
  await user.clear(input);
  await user.keyboard("{Enter}");
  expect(screen.getByRole("alert").textContent).toMatch(/1.*50/);
  expect(onRenameTag).not.toHaveBeenCalled();

  // Server error stays inline under input
  await user.type(input, "ServerFail");
  await user.keyboard("{Enter}");
  expect(onRenameTag).toHaveBeenCalledWith("t1", "ServerFail");
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Already taken");

  // Escape cancels without saving
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("textbox", { name: "Tag Name" })).toBeNull();

  // Save via green check button
  await user.click(screen.getByRole("button", { name: "Rename tag Example" }));
  const input2 = screen.getByRole("textbox", { name: "Tag Name" });
  await user.clear(input2);
  await user.type(input2, "Renamed");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(onRenameTag).toHaveBeenCalledWith("t1", "Renamed");
  expect(screen.queryByRole("textbox", { name: "Tag Name" })).toBeNull();
});

test("count badge loads and keeps the visible record count and delete shows confirmation and toast", async () => {
  const onCountTag = vi.fn(async () => 7);
  const onDeleteTag = vi.fn(async () => null);
  const { user } = setup({
    tags: [makeTag({ id: "t1", name: "Important", modifiedByName: "Sample Editor" })],
    onCountTag,
    onDeleteTag,
  });

  // Last edited: avatar tooltip on focus + date without time
  const expectedDate = formatDate("2026-10-17T10:30:00Z", DEFAULT_FORMAT);
  expect(screen.getByText(expectedDate)).toBeTruthy();
  const avatar = screen.getByRole("img", { name: "Sample Editor" });
  avatar.focus();
  expect(await screen.findByRole("tooltip")).toHaveProperty("textContent", "Sample Editor");

  // Count badge starts as ### and stays as the loaded number
  const badge = screen.getByRole("button", { name: "Show record count for tag Important" });
  expect(badge.textContent).toBe("###");
  await user.click(badge);
  expect(onCountTag).toHaveBeenCalledWith("t1");
  const loadedBadge = await screen.findByRole("button", { name: "7 records for tag Important" });
  expect(loadedBadge.textContent).toBe("7");
  expect(loadedBadge.className).toContain("opacity-100");

  // Delete confirmation & toast
  await user.click(screen.getByRole("button", { name: "Delete tag Important" }));
  expect(screen.getByText("Are you sure you want to delete Tag - Important?")).toBeTruthy();
  expect(onDeleteTag).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Yes, delete" }));
  expect(onDeleteTag).toHaveBeenCalledWith("t1");
  expect(await screen.findByText("Tag deleted successfully")).toBeTruthy();
});

test("read-only view hides New Tag button, colour menu, and row actions", () => {
  setup({
    canManage: false,
    tags: [makeTag({ id: "t1", name: "ReadOnly", color: "#57b1fd" })],
  });

  expect(screen.getByText("ReadOnly")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "New Tag" })).toBeNull();
  const table = screen.getByRole("table", { name: "Tags table" });
  expect(within(table).queryAllByRole("button")).toHaveLength(0);
  expect(within(table).getByRole("img", { name: "#57b1fd" })).toBeTruthy();
});

test("hides mutations without management permission and reports load errors", () => {
  setup({ canManage: false, error: "Permission denied" });
  expect(screen.queryByRole("button", { name: "New Tag" })).toBeNull();
  expect(screen.getByRole("alert").textContent).toBe("Permission denied");
});
