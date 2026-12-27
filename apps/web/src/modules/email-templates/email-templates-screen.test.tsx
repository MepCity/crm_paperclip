import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearToasts } from "@/components/ui/toast";
import { render } from "@/test/render";
import { EmailTemplatesScreen } from "./email-templates-screen";
import { createFixtureTemplatesPort } from "./fixture-port";

afterEach(() => {
  cleanup();
  clearToasts();
});

function open(port = seeded()) {
  render(<EmailTemplatesScreen port={port} />);
  return { port, user: userEvent.setup() };
}
function seeded() {
  return createFixtureTemplatesPort(
    [
      { name: "Lead Welcome", isFavorite: true, folderId: "folder-9" },
      {
        name: "Deal Alert",
        module: "Deals",
        isMine: false,
        visibility: "public",
        isAssociated: true,
      },
      { name: "Contact Follow-up", module: "Contacts", isMine: false, visibility: "shared" },
      { name: "Unfinished", status: "draft" },
    ],
    [{ id: "folder-9", name: "Onboarding", isMine: true }],
  );
}
const names = () =>
  screen
    .queryAllByRole("button", { name: /^Actions for (?!Onboarding)/ })
    .map((button) => button.getAttribute("aria-label")?.replace("Actions for ", ""));
async function choose(user: ReturnType<typeof userEvent.setup>, of: string, action: string) {
  await user.click(await screen.findByRole("button", { name: `Actions for ${of}` }));
  await user.click(await screen.findByRole("menuitem", { name: action }));
}

describe("EmailTemplatesScreen", () => {
  it("keeps the header controls and shows no sample rows for a new organization", async () => {
    open(createFixtureTemplatesPort());
    expect(await screen.findByText("No records to display.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Templates" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Email" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "Inventory" }).getAttribute("href")).toBe(
      "?type=inventory",
    );
    expect(screen.getByRole("tab", { name: "Mail Merge" }).getAttribute("href")).toBe(
      "?type=merge",
    );
    for (const name of ["Template Name", "Modified By", "Last Used", "Stats"])
      expect(screen.getByRole("columnheader", { name })).toBeTruthy();
  });

  it("uses arrow keys to focus a template type before activating it", async () => {
    const { user } = open(createFixtureTemplatesPort());
    const email = screen.getByRole("tab", { name: "Email" });
    email.focus();
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Inventory" }));
    expect(email.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel", { name: "Email" })).toBeTruthy();
  });

  it("filters by standard folder, own folder, module and name", async () => {
    const { user } = open();
    await screen.findByText("Lead Welcome");
    const pick = (name: string) => user.click(screen.getByRole("button", { name }));
    for (const [folder, expected] of [
      ["Favorites", ["Lead Welcome"]],
      ["Associated Templates", ["Deal Alert"]],
      ["Created by me", ["Lead Welcome", "Unfinished"]],
      ["Shared with me", ["Contact Follow-up"]],
      ["Public Email Templates", ["Deal Alert"]],
      ["Onboarding", ["Lead Welcome"]],
      ["All Templates", ["Lead Welcome", "Deal Alert", "Contact Follow-up", "Unfinished"]],
    ] as const) {
      await pick(folder);
      expect(names(), folder).toEqual(expected);
    }
    await user.selectOptions(screen.getByRole("combobox", { name: "All Modules" }), "Deals");
    expect(names()).toEqual(["Deal Alert"]);
    await user.selectOptions(screen.getByRole("combobox", { name: "All Modules" }), "All Modules");
    await user.type(screen.getByRole("searchbox", { name: "Search Template" }), "FOLLOW");
    expect(names()).toEqual(["Contact Follow-up"]);
    await user.type(screen.getByRole("searchbox", { name: "Search Template" }), "zzz");
    expect(screen.getByText("No records to display.")).toBeTruthy();
  });

  it("stores a favorite, a clone, a move and a deletion", async () => {
    const { user, port } = open();
    await user.click(await screen.findByRole("button", { name: "Add Deal Alert to favorites" }));
    expect(
      await screen.findByRole("button", { name: "Remove Deal Alert from favorites" }),
    ).toBeTruthy();

    await choose(user, "Deal Alert", "Clone");
    const clone = await screen.findByRole("dialog", { name: "Clone template" });
    await user.click(within(clone).getByRole("button", { name: "Clone" }));
    await screen.findByText("Copy of Deal Alert");

    await choose(user, "Deal Alert", "Move to folder");
    const move = await screen.findByRole("dialog", { name: "Move Deal Alert" });
    await user.click(within(move).getByRole("button", { name: /Folder/ }));
    await user.click(await screen.findByRole("option", { name: "Onboarding" }));
    await user.click(within(move).getByRole("button", { name: "Move to folder" }));
    await waitFor(async () =>
      expect((await port.list()).templates.find((row) => row.name === "Deal Alert")?.folderId).toBe(
        "folder-9",
      ),
    );

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await choose(user, "Unfinished", "Delete");
    const confirm = await screen.findByRole("alertdialog", { name: "Delete template?" });
    expect((await port.list()).templates).toHaveLength(5);
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(names()).not.toContain("Unfinished"));
  });

  it("shares with a chosen person", async () => {
    const { user, port } = open();
    const setSharing = vi.spyOn(port, "setSharing");
    await choose(user, "Lead Welcome", "Share");
    const dialog = await screen.findByRole("dialog", { name: "Share Lead Welcome" });
    await user.click(
      await within(dialog).findByRole("radio", { name: "Selected people and roles" }),
    );
    // Shared with nobody would be the same as private, so it cannot be saved.
    expect(within(dialog).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(
      true,
    );
    await user.click(within(dialog).getByRole("button", { name: /Add/ }));
    await user.click(await screen.findByRole("option", { name: "Sam Lee" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(setSharing).toHaveBeenCalledWith("template-1", {
        visibility: "shared",
        shares: [{ type: "user", id: "user-1" }],
      }),
    );
  });

  it("creates, renames and deletes a folder and keeps its templates", async () => {
    const { user, port } = open();
    await screen.findByText("Lead Welcome");
    await user.click(screen.getByRole("button", { name: "New Folder" }));
    await user.type(await screen.findByRole("textbox", { name: "Name" }), "Sales");
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByRole("button", { name: "Sales" })).toBeTruthy();

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Onboarding" }));
    await choose(user, "Onboarding", "Delete");
    const confirm = await screen.findByRole("alertdialog", { name: "Delete folder?" });
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Onboarding" })).toBeNull());
    expect(names()).toContain("Lead Welcome");
    expect((await port.list()).templates[0]?.folderId).toBeNull();
  });

  it("says when the list cannot be loaded and tries again", async () => {
    const port = seeded();
    vi.spyOn(port, "list").mockRejectedValueOnce(new Error("down"));
    const { user } = open(port);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Templates could not be loaded.",
    );
    expect(screen.queryByText("No records to display.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Lead Welcome")).toBeTruthy();
  });

  it("opens a stored template, changes it and asks before losing a change", async () => {
    const port = createFixtureTemplatesPort([
      { name: "Lead Welcome", subject: "Hello", bodyHtml: "<p>Body</p>" },
    ]);
    const { user } = open(port);
    await user.click(await screen.findByRole("button", { name: "Lead Welcome" }));
    const name = await screen.findByRole("textbox", { name: "Template name" });
    expect((name as HTMLInputElement).value).toBe("Lead Welcome");
    expect(screen.getByRole("textbox", { name: "Template body" }).innerHTML).toBe("<p>Body</p>");
    await user.type(name, " 2");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    await user.click(within(confirm).getByRole("button", { name: "Keep editing" }));
    await user.click(await screen.findByRole("button", { name: "Save" }));
    await user.click(await screen.findByRole("menuitem", { name: "Save now" }));
    expect(await screen.findByText("Lead Welcome 2")).toBeTruthy();
    expect(await port.get("template-1")).toMatchObject({
      name: "Lead Welcome 2",
      subject: "Hello",
      bodyHtml: "<p>Body</p>",
      status: "active",
    });
  });
});
