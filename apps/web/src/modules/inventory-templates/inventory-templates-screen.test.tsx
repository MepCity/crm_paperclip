import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { clearToasts, ToastProvider } from "@/components/ui/toast";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { InventoryTemplatesScreen, MergeTemplatesScreen } from "./inventory-templates-screen";
import { createTestPort } from "./testing-port";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  clearToasts();
});

async function open(port = createTestPort(), language: "en" | "tr" = "en") {
  render(
    <LanguageProvider language={language}>
      <ToastProvider>
        <InventoryTemplatesScreen orgSlug="acme" port={port} />
      </ToastProvider>
    </LanguageProvider>,
  );
  await waitFor(() => expect(screen.getAllByRole("row").length).toBeGreaterThan(1));
  return { port, user: userEvent.setup() };
}
const rows = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.textContent ?? "");

it("lists the ready templates in the reader's language, with their module and the default", async () => {
  await open(undefined, "tr");
  expect(rows()).toHaveLength(4);
  expect(screen.getByText("Teklif Şablonu")).toBeDefined();
  expect(rows().every((row) => row.includes("Varsayılan"))).toBe(true);
  expect(screen.getByRole("tab", { name: "Envanter" }).getAttribute("aria-selected")).toBe("true");
});

it("filters by folder and by name", async () => {
  const { user } = await open(
    createTestPort([
      { name: "Mine", isFavorite: true },
      { name: "Theirs", isMine: false, visibility: "shared", canEdit: false },
    ]),
  );
  for (const [folder, count] of [
    ["Favorites", 1],
    ["Created by me", 1],
    ["Shared with me", 1],
    ["Public Inventory Templates", 4],
  ] as const) {
    await user.click(screen.getByRole("button", { name: folder }));
    expect(rows()).toHaveLength(count);
  }
  await user.click(screen.getByRole("button", { name: "Shared with me" }));
  expect((screen.getByRole("button", { name: "Theirs" }) as HTMLButtonElement).disabled).toBe(true);
});

it("makes a public template the default and shares one for editing", async () => {
  const { port, user } = await open(
    createTestPort([{ name: "Open", visibility: "public" }, { name: "Mine" }]),
  );
  const menuOf = async (name: string) => {
    const row = screen.getByText(name).closest("tr") as HTMLElement;
    await user.click(within(row).getAllByRole("button").at(-1) as HTMLElement);
  };
  await menuOf("Open");
  await user.click(await screen.findByRole("menuitem", { name: "Use as default" }));
  await waitFor(() => expect(port.setDefault).toHaveBeenCalledWith("template-1", true));

  await menuOf("Mine");
  expect(
    (await screen.findByRole("menuitem", { name: "Use as default" })).getAttribute("aria-disabled"),
  ).toBe("true");
  await user.click(screen.getByRole("menuitem", { name: "Share" }));
  await user.click(await screen.findByRole("radio", { name: /^Selected people/ }));
  await user.click(screen.getByRole("button", { name: /Add/ }));
  await user.click(await screen.findByRole("option", { name: "Group: Sales" }));
  await user.selectOptions(await screen.findByLabelText("What Group: Sales may do"), "edit");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(port.setSharing).toHaveBeenCalledWith("template-2", {
      visibility: "shared",
      publicEdit: false,
      shares: [{ type: "group", id: "g", canEdit: true }],
    }),
  );
});

it("keeps letters of every module in a list of their own", async () => {
  const port = createTestPort();
  port.list.mockResolvedValue({
    folders: [],
    templates: [
      { ...(await port.get("ready-Quotes")), id: "l", module: "Contacts", name: "Letter" },
    ].map((letter) => ({ ...letter, isReady: false, isDefault: false, isMine: true })),
  });
  const letters = () =>
    render(
      <ToastProvider>
        <MergeTemplatesScreen orgSlug="acme" port={port} />
      </ToastProvider>,
    );
  letters();
  await waitFor(() => expect(rows()).toHaveLength(1));
  expect(rows()[0]).toContain("Contacts");
  expect(screen.getByRole("tab", { name: "Mail Merge" }).getAttribute("aria-selected")).toBe(
    "true",
  );
  const user = userEvent.setup();
  await user.click(
    within(screen.getAllByRole("row")[1] as HTMLElement)
      .getAllByRole("button")
      .at(-1) as HTMLElement,
  );
  await screen.findByRole("menuitem", { name: "Share" });
  expect(screen.queryByRole("menuitem", { name: "Use as default" })).toBeNull();
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "New Template" }));
  await user.click(await screen.findByRole("button", { name: "Next" }));
  expect(screen.getByRole("list", { name: "Designs" }).children).toHaveLength(4);
});
