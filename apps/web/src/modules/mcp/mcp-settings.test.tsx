import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { english, turkish } from "@/i18n/catalogs";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { McpSettingsScreen } from "./mcp-settings-screen";
import type { ToolGroup } from "./model";
import { loadMcpToolPicker, updateMcpServer } from "./settings-actions";
import { ToolChoices } from "./tool-picker";

const groups: ToolGroup[] = [
  {
    key: "records",
    tools: [
      { name: "getRecords", title: "Read CRM records" },
      { name: "createRecords", title: "Create CRM records" },
    ],
  },
  { key: "organization", tools: [{ name: "getOrganization", title: "Organization details" }] },
];

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./settings-actions", () => ({
  loadMcpToolPicker: vi.fn(async () => ({ groups })),
  updateMcpServer: vi.fn(async () => ({ id: "own-server" })),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each([
  {
    language: "en",
    heading: english.mcp.title,
    create: "Create Server",
    name: "Server Name",
    choose: "Select Tools",
    records: "Records",
    selected: "2 tools selected",
    save: "Save",
  },
  {
    language: "tr",
    heading: turkish.mcp.title,
    create: "Sunucu Oluştur",
    name: "Sunucu Adı",
    choose: "Araç Seç",
    records: "Kayıtlar",
    selected: "2 araç seçildi",
    save: "Kaydet",
  },
] as const)("opens and uses the localized picker by keyboard in $language", async (words) => {
  const user = userEvent.setup();
  render(
    <LanguageProvider language={words.language}>
      <McpSettingsScreen orgSlug="sample" servers={[]} choices={null} manager />
    </LanguageProvider>,
  );
  expect(screen.getByRole("heading", { name: words.heading })).toBeTruthy();
  await user.tab();
  await user.keyboard("{Enter}");
  const editor = within(await screen.findByRole("dialog", { name: words.create }));
  await user.type(editor.getByRole("textbox", { name: words.name }), "Records service");
  expect(loadMcpToolPicker).not.toHaveBeenCalled();
  const show = editor.getByRole("button", { name: words.choose });
  show.focus();
  await user.keyboard("{Enter}");
  const checkbox = await editor.findByRole("checkbox", { name: words.records });
  checkbox.focus();
  await user.keyboard(" ");
  expect(checkbox).toHaveProperty("checked", true);
  expect(editor.getByText(words.selected)).toBeTruthy();
  await user.click(editor.getByRole("button", { name: words.save }));
  await waitFor(() =>
    expect(updateMcpServer).toHaveBeenCalledWith("sample", {
      kind: "create",
      name: "Records service",
      description: "",
      audience: null,
      tools: ["getRecords", "createRecords"],
    }),
  );
});

it("searches titles, toggles only matching tools, and preserves choices outside the search", async () => {
  const user = userEvent.setup();
  function Selection() {
    const [value, setValue] = useState<string[]>(["getRecords"]);
    return <ToolChoices groups={groups} value={value} onChange={setValue} />;
  }
  render(<Selection />);
  const search = screen.getByRole("searchbox", { name: "Search tools" });
  await user.type(search, "Create CRM");
  expect(screen.queryByRole("checkbox", { name: "getRecords" })).toBeNull();
  await user.click(screen.getByRole("checkbox", { name: "Records" }));
  expect(screen.getByText("2 tools selected")).toBeTruthy();
  await user.clear(search);
  expect(screen.getByRole("checkbox", { name: "getRecords" })).toHaveProperty("checked", true);
  await user.click(screen.getByRole("checkbox", { name: "getRecords" }));
  expect(screen.getByRole("checkbox", { name: "Records" })).toHaveProperty("indeterminate", true);
});

it("requires a selected user and submits the chosen member", async () => {
  const user = userEvent.setup();
  render(
    <McpSettingsScreen
      orgSlug="sample"
      servers={[]}
      choices={{
        user: [{ id: "member-1", name: "Support account" }],
        group: [],
        profile: [],
        role: [],
      }}
      manager
    />,
  );
  await user.click(screen.getByRole("button", { name: "Create Server" }));
  const form = within(await screen.findByRole("dialog", { name: "Create Server" }));
  await user.type(form.getByRole("textbox", { name: "Server Name" }), "Support tools");
  await user.click(form.getByRole("radio", { name: "Selected Users" }));
  await user.click(form.getByRole("button", { name: "Save" }));
  expect(await form.findByText("Select at least one user.")).toBeTruthy();
  expect(updateMcpServer).not.toHaveBeenCalled();
  await user.click(form.getByRole("button", { name: "Users" }));
  await user.click(screen.getByRole("option", { name: "Support account" }));
  await user.keyboard("{Escape}");
  await user.click(form.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(updateMcpServer).toHaveBeenCalledWith(
      "sample",
      expect.objectContaining({ audience: [{ kind: "user", id: "member-1" }] }),
    ),
  );
});

it("opens the rotation confirmation from the overview and keeps Global tools fixed", async () => {
  const user = userEvent.setup();
  const base = {
    tags: [],
    url: "https://crm.example/mcp/sample/global",
    tools: [],
    allowed: true,
    audience: null,
  };
  render(
    <McpSettingsScreen
      orgSlug="sample"
      choices={null}
      manager
      servers={[
        { ...base, id: "own-private", name: "Private tools", key: "own" },
        { ...base, id: "global", name: "global", key: "global" },
      ]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Global" }));
  const global = within(await screen.findByRole("dialog", { name: "Global" }));
  await user.click(global.getByRole("tab", { name: "Tools" }));
  expect(global.queryByRole("button", { name: "Manage" })).toBeNull();
  await user.click(global.getByRole("button", { name: "Close" }));

  await user.click(screen.getByRole("button", { name: "Private tools" }));
  const own = within(await screen.findByRole("dialog", { name: "Private tools" }));
  await user.click(own.getByRole("button", { name: "More" }));
  await user.click(screen.getByRole("menuitem", { name: "Regenerate Server URL" }));
  const confirm = within(await screen.findByRole("alertdialog"));
  expect(confirm.getByText(/old address will stop working/)).toBeTruthy();
  expect(updateMcpServer).not.toHaveBeenCalled();
  await user.click(confirm.getByRole("button", { name: "Confirm" }));
  await waitFor(() =>
    expect(updateMcpServer).toHaveBeenCalledWith("sample", {
      kind: "regenerate",
      id: "own-private",
    }),
  );
});
