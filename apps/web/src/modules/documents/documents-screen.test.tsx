// @vitest-environment jsdom
import { NotFoundError } from "@crm/core/errors";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts, ToastProvider } from "@/components/ui/toast";
import { LanguageProvider } from "@/i18n/client-provider";
import { DocumentsScreen } from "./documents-screen";
import { createFixtureDocumentsPort } from "./fixture-port";
import { DOCUMENT_SEARCH, type DocumentItem, type DocumentsPort } from "./port";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

let port: DocumentsPort;
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  port = createFixtureDocumentsPort();
});
afterEach(() => {
  DOCUMENT_SEARCH.shown = false;
  cleanup();
  clearToasts();
  vi.unstubAllGlobals();
});

const phoneLayout = () =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(width < 48rem)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));

const show = (folder?: string, given = port) => {
  if (folder) window.history.replaceState(null, "", `/?folder=${folder}`);
  return render(
    <ToastProvider>
      <DocumentsScreen port={given} orgSlug="acme" />
    </ToastProvider>,
  );
};
const list = () => screen.getByRole("list", { name: "Documents" });
const names = () =>
  within(list())
    .queryAllByRole("checkbox")
    .map((box) => box.closest("li")?.querySelector("button")?.textContent);
const file = (name: string, content = "content") => new File([content], name);
const choose = (files: File[]) =>
  fireEvent.change(screen.getByTestId("document-input"), { target: { files } });

async function rowAction(name: string, action: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: `More actions for ${name}` }));
  await user.click(await screen.findByRole("menuitem", { name: action }));
}

describe("DocumentsScreen", () => {
  it("keeps the search field off the page and the trash on it", async () => {
    show();
    expect(await screen.findByRole("button", { name: "Trash" })).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Zia" }).disabled).toBe(true);
  });

  it("closes the phone folder tree on navigation and when details open", async () => {
    phoneLayout();
    show();
    const control = screen.getByRole("button", { name: "Folders" });
    expect(control.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(control);
    const tree = screen.getByRole("complementary", { name: "Folders" });
    expect(tree.hasAttribute("data-open")).toBe(true);
    fireEvent.click(await within(tree).findByRole("button", { name: "Projects" }));
    expect(control.getAttribute("aria-expanded")).toBe("false");
    expect(tree.hasAttribute("data-open")).toBe(false);
    await within(list()).findByRole("button", { name: "Contracts" });

    fireEvent.click(control);
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(await screen.findByRole("region", { name: "Details" })).toBeTruthy();
    expect(control.getAttribute("aria-expanded")).toBe("false");
  });

  it("puts the phone tools before the list and moves focus in and out of the folder tree", async () => {
    phoneLayout();
    const user = userEvent.setup();
    show();
    await within(list()).findByRole("button", { name: "Workspace Files" });
    const folders = screen.getByRole("button", { name: "Folders" });
    const details = screen.getByRole("button", { name: "Details" });
    for (const control of [folders, details])
      expect(
        control.compareDocumentPosition(list()) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    await user.tab();
    expect(document.activeElement).toBe(folders);
    await user.tab();
    expect(document.activeElement).toBe(details);

    await user.click(folders);
    const tree = screen.getByRole("complementary", { name: "Folders" });
    expect(tree.contains(document.activeElement)).toBe(true);
    await user.keyboard("{Escape}");
    expect(folders.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(folders);
  });

  it("opens a team folder newest first and sorts by the header and the menu", async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "Projects" }));
    await screen.findByText("Contracts");
    expect(names()).toEqual(["Contracts", "Price list.pdf", "Proposals"]);
    await user.click(screen.getByRole("button", { name: "Name" }));
    await waitFor(() => expect(names()).toEqual(["Contracts", "Price list.pdf", "Proposals"]));
    await user.click(screen.getByRole("button", { name: "Sort" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Name (Z–A)" }));
    await waitFor(() => expect(names()).toEqual(["Proposals", "Price list.pdf", "Contracts"]));
  });

  it("filters by type and says when nothing matches", async () => {
    const user = userEvent.setup();
    show("team-projects");
    await screen.findByText("Contracts");
    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "PDF" }));
    await user.keyboard("{Escape}");
    expect(names()).toEqual(["Price list.pdf"]);
    await user.click(screen.getByRole("button", { name: "Filter, 1 active" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "PDF" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Images" }));
    await user.keyboard("{Escape}");
    expect(await screen.findByText("No item matches the filter.")).toBeTruthy();
  });

  it("keeps the open folder in the address and goes back through the path", async () => {
    const user = userEvent.setup();
    show("team-projects");
    await user.click(await screen.findByRole("button", { name: "Proposals" }));
    await screen.findByText("Draft proposal.docx");
    expect(window.location.search).toBe("?folder=f1");
    await user.click(screen.getByRole("button", { name: "Archive" }));
    await screen.findByText("No items available.");
    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(crumb.textContent).toContain("ProjectsProposalsArchive");
    await user.click(within(crumb).getByRole("button", { name: "Projects" }));
    await screen.findByText("Contracts");
    await user.click(within(crumb).getByRole("button", { name: "Sub folders" }));
    await user.click(await screen.findByRole("menuitem", { name: "Proposals" }));
    await screen.findByText("Draft proposal.docx");
  });

  it("offers a reader no way to change a read-only folder", async () => {
    const user = userEvent.setup();
    show("team-sales");
    await screen.findByText("Quarterly targets.xlsx");
    expect(screen.getByLabelText("Locked")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New folder" })).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "More actions for Quarterly targets.xlsx" }),
    );
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Open",
      "Download",
      "Versions",
      "Details",
    ]);
  });

  it("creates team folders and folders, renames, trashes and restores", async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "Add team folder" }));
    await user.type(await screen.findByRole("textbox", { name: "Name" }), "Şantiye");
    await user.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByText("No items available.");
    expect(screen.getByRole("button", { name: "Şantiye" }).getAttribute("aria-current")).toBe(
      "true",
    );
    await user.click(screen.getByRole("button", { name: "New folder" }));
    await user.type(await screen.findByRole("textbox", { name: "Name" }), "Photos{Enter}");
    await waitFor(() => expect(names()).toEqual(["Photos"]));

    await rowAction("Photos", "Rename");
    const input = await screen.findByRole("textbox", { name: "Name" });
    await user.clear(input);
    await user.type(input, "Pictures{Enter}");
    await waitFor(() => expect(names()).toEqual(["Pictures"]));

    await rowAction("Pictures", "Move to Trash");
    await screen.findByText("No items available.");
    await user.click(screen.getByRole("button", { name: "Trash" }));
    await rowAction("Pictures", "Restore");
    await user.click(screen.getByRole("button", { name: "Şantiye" }));
    await waitFor(() => expect(names()).toEqual(["Pictures"]));
  });

  it("uploads several files, refuses bad ones and asks about a taken name", async () => {
    const user = userEvent.setup();
    const upload = vi.spyOn(port, "upload");
    show("team-projects");
    await screen.findByText("Contracts");
    choose([file("plan.pdf"), file("page.html"), file("empty.txt", ""), file("Price list.pdf")]);
    const uploads = await screen.findByRole("list", { name: "Uploads" });
    await waitFor(() => expect(names()).toContain("plan.pdf"));
    expect(within(uploads).getByText(/This file type is not allowed/)).toBeTruthy();
    expect(within(uploads).getByText("The file is empty.")).toBeTruthy();
    await user.click(await within(uploads).findByRole("button", { name: "Keep both" }));
    await waitFor(() => expect(names()).toContain("Copy of Price list.pdf"));
    expect(upload.mock.calls.map(([, sent, choice]) => [sent.name, choice])).toEqual([
      ["plan.pdf", "fail"],
      ["Price list.pdf", "fail"],
      ["Price list.pdf", "rename"],
    ]);
  });

  it("shows a failed upload with its reason and tries it again", async () => {
    const user = userEvent.setup();
    const upload = vi.spyOn(port, "upload").mockRejectedValueOnce(new Error("network"));
    show("team-projects");
    await screen.findByText("Contracts");
    choose([file("plan.pdf")]);
    expect(await screen.findByText("The upload was interrupted. Nothing was saved.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(names()).toContain("plan.pdf"));
    expect(upload).toHaveBeenCalledTimes(2);
  });

  it("takes dropped files, but not into a read-only folder", async () => {
    const upload = vi.spyOn(port, "upload");
    const view = show("team-projects");
    await screen.findByText("Contracts");
    const data = { files: [file("dropped.pdf")], types: ["Files"] };
    fireEvent.drop(screen.getByRole("main"), { dataTransfer: data });
    await waitFor(() => expect(names()).toContain("dropped.pdf"));
    view.unmount();
    show("team-sales");
    await screen.findByText("Quarterly targets.xlsx");
    fireEvent.drop(screen.getByRole("main"), { dataTransfer: data });
    expect(await screen.findByText("You cannot add items to this folder.")).toBeTruthy();
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("moves selected items and shares one with a person", async () => {
    const user = userEvent.setup();
    const move = vi.spyOn(port, "move");
    const setShares = vi.spyOn(port, "setShares");
    show("team-projects");
    await screen.findByText("Contracts");
    await user.click(screen.getByRole("checkbox", { name: "Select Price list.pdf" }));
    await user.click(screen.getByRole("button", { name: "Move" }));
    const dialog = await screen.findByRole("dialog", { name: "Move “Price list.pdf”" });
    const confirm = within(dialog).getByRole("button", { name: "Move here" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await user.click(await within(dialog).findByRole("button", { name: "Projects" }));
    await user.click(await within(dialog).findByRole("button", { name: "Contracts" }));
    await user.click(confirm);
    await waitFor(() => expect(names()).toEqual(["Contracts", "Proposals"]));
    expect(move).toHaveBeenCalledWith("d1", "f2");

    await rowAction("Contracts", "Share");
    const share = await screen.findByRole("dialog", { name: "Share “Contracts”" });
    await user.click(await within(share).findByRole("button", { name: /Add people or roles/ }));
    await user.click(await screen.findByRole("option", { name: "Sam Lee" }));
    await user.click(await within(share).findByRole("button", { name: /Access of Sam Lee/ }));
    await user.click(await screen.findByRole("option", { name: "Can edit" }));
    await user.click(within(share).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(setShares).toHaveBeenCalledWith("f2", [{ type: "user", id: "u2", level: "edit" }]),
    );
  });

  it("shows details and versions, and restores an older version", async () => {
    const user = userEvent.setup();
    const restore = vi.spyOn(port, "restoreVersion");
    show("team-projects");
    await screen.findByText("Contracts");
    await rowAction("Price list.pdf", "Versions");
    const panel = await screen.findByRole("region", { name: "Details" });
    await within(panel).findByText("Version 1 · Current");
    expect(within(panel).getByText("Projects")).toBeTruthy();
    fireEvent.change(within(panel).getByTestId("new-version-input"), {
      target: { files: [file("newer.pdf")] },
    });
    await within(panel).findByText("Version 2 · Current");
    await user.click(within(panel).getByRole("button", { name: "Restore" }));
    await within(panel).findByText("Version 3 · Current");
    expect(restore).toHaveBeenCalledWith("d1", "d1-v1");
  });

  it("moves phone keyboard focus from a row menu to its versions and back", async () => {
    phoneLayout();
    const user = userEvent.setup();
    show("team-projects");
    const trigger = await screen.findByRole("button", { name: "More actions for Price list.pdf" });
    trigger.focus();
    await user.keyboard("{Enter}");
    const versions = await screen.findByRole("menuitem", { name: "Versions" });
    versions.focus();
    await user.keyboard("{Enter}");
    const panel = await screen.findByRole("region", { name: "Details" });
    const close = within(panel).getByRole("button", { name: "Close" });
    await waitFor(() => expect(document.activeElement).toBe(close));
    await within(panel).findByText("Version 1 · Current");
    await user.tab();
    expect(document.activeElement).toBe(
      within(panel).getByRole("button", { name: "Upload new version" }),
    );
    await user.tab({ shift: true });
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("region", { name: "Details" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("previews text as text and never as markup", async () => {
    const user = userEvent.setup();
    const markup = "<img src=x onerror=alert(1)>";
    port.search = async () => [
      { ...(await port.getDetails("d1")), id: "t1", name: "notes.txt" } as DocumentItem,
    ];
    port.readContent = async () =>
      ({
        size: 5,
        slice: () => ({ arrayBuffer: async () => new TextEncoder().encode(markup).buffer }),
      }) as never;
    DOCUMENT_SEARCH.shown = true;
    show();
    await user.type(await screen.findByRole("searchbox", { name: "Search" }), "notes");
    await user.click(await screen.findByRole("button", { name: "notes.txt" }));
    const dialog = await screen.findByRole("dialog", { name: "notes.txt" });
    expect(await within(dialog).findByText(markup)).toBeTruthy();
    expect(dialog.querySelector("img")).toBeNull();
  });

  it("previews a Windows-1254 file with its Turkish letters", async () => {
    const user = userEvent.setup();
    port.search = async () => [
      { ...(await port.getDetails("d1")), id: "t2", name: "liste.csv" } as DocumentItem,
    ];
    const bytes = new Uint8Array([
      0xde, 0x61, 0x68, 0x69, 0x6e, 0x3b, 0xdd, 0x7a, 0x6d, 0x69, 0x72,
    ]);
    port.readContent = async () =>
      ({ size: bytes.length, slice: () => ({ arrayBuffer: async () => bytes.buffer }) }) as never;
    DOCUMENT_SEARCH.shown = true;
    show();
    await user.type(await screen.findByRole("searchbox", { name: "Search" }), "liste");
    await user.click(await screen.findByRole("button", { name: "liste.csv" }));
    const dialog = await screen.findByRole("dialog", { name: "liste.csv" });
    expect(await within(dialog).findByText("Şahin;İzmir")).toBeTruthy();
  });

  it("says when a folder is missing or cannot be loaded, without old rows", async () => {
    show("nope");
    expect((await screen.findByRole("alert")).textContent).toContain("not shared with you");
    cleanup();
    const broken = { ...port, listItems: () => Promise.reject(new Error("x")) };
    show("team-projects", broken);
    expect((await screen.findByRole("alert")).textContent).toContain("could not be loaded");
    expect(names()).toEqual([]);
    cleanup();
    show("team-projects", { ...port, listFolders: () => Promise.reject(new NotFoundError()) });
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("ignores a late response of a previous folder", async () => {
    const user = userEvent.setup();
    let release: (rows: readonly DocumentItem[]) => void = () => {};
    const slow: DocumentsPort = {
      ...port,
      listItems: (id, sort) =>
        id === "my"
          ? new Promise((resolve) => {
              release = resolve;
            })
          : port.listItems(id, sort),
    };
    show(undefined, slow);
    await user.click(await screen.findByRole("button", { name: /Sales Team/ }));
    await screen.findByText("Quarterly targets.xlsx");
    release([{ ...(await port.getDetails("d1")), name: "Late row" }]);
    await Promise.resolve();
    expect(screen.queryByText("Late row")).toBeNull();
  });

  it("localizes standard folders and keeps custom names alongside the green folder icons", async () => {
    const user = userEvent.setup();
    const recordPort: DocumentsPort = {
      ...port,
      listItems: async (folderId) => {
        if (folderId === "my") {
          return [
            {
              id: "my-Accounts",
              name: "Accounts",
              kind: "folder",
              uploadedBy: "Ada",
              modifiedBy: "Ada",
              modifiedAt: "2026-10-06T09:30:00Z",
              createdAt: "2026-10-06T09:30:00Z",
              parentId: "my",
              level: "view",
              size: null,
              mediaType: null,
              version: null,
            },
            {
              id: "my-CustomModule5",
              name: "Mülkler",
              kind: "folder",
              uploadedBy: "Ada",
              modifiedBy: "Ada",
              modifiedAt: "2026-10-06T09:30:00Z",
              createdAt: "2026-10-06T09:30:00Z",
              parentId: "my",
              level: "view",
              size: null,
              mediaType: null,
              version: null,
            },
          ];
        }
        if (folderId === "my-CustomModule5") {
          return [
            {
              id: "my-CustomModule5-rec1",
              name: "Kuzey Villa",
              kind: "folder",
              uploadedBy: "Ada",
              modifiedBy: "Ada",
              modifiedAt: "2026-10-06T09:30:00Z",
              createdAt: "2026-10-06T09:30:00Z",
              parentId: "my-CustomModule5",
              level: "view",
              size: null,
              mediaType: null,
              version: null,
            },
          ];
        }
        if (folderId === "my-CustomModule5-rec1") {
          return [
            {
              id: "my-CustomModule5-rec1-attachments",
              name: "Attachments",
              kind: "folder",
              uploadedBy: "Ada",
              modifiedBy: "Ada",
              modifiedAt: "2026-10-06T09:30:00Z",
              createdAt: "2026-10-06T09:30:00Z",
              parentId: "my-CustomModule5-rec1",
              level: "view",
              size: null,
              mediaType: null,
              version: null,
            },
          ];
        }
        return [];
      },
      getDetails: async (id) => ({
        id,
        name:
          id === "my-CustomModule5"
            ? "Mülkler"
            : id === "my-CustomModule5-rec1"
              ? "Kuzey Villa"
              : "Attachments",
        kind: "folder",
        uploadedBy: "Ada",
        modifiedBy: "Ada",
        modifiedAt: "2026-10-06T09:30:00Z",
        createdAt: "2026-10-06T09:30:00Z",
        parentId: "my",
        level: "view",
        size: null,
        mediaType: null,
        version: null,
        path:
          id === "my-CustomModule5"
            ? [{ id: "my", name: "My Folders" }]
            : id === "my-CustomModule5-rec1"
              ? [
                  { id: "my", name: "My Folders" },
                  { id: "my-CustomModule5", name: "Mülkler" },
                ]
              : [
                  { id: "my", name: "My Folders" },
                  { id: "my-CustomModule5", name: "Mülkler" },
                  { id: "my-CustomModule5-rec1", name: "Kuzey Villa" },
                ],
        versionCount: 0,
        totalSize: 0,
      }),
    };

    render(
      <LanguageProvider language="tr">
        <ToastProvider>
          <DocumentsScreen port={recordPort} orgSlug="acme" />
        </ToastProvider>
      </LanguageProvider>,
    );

    await screen.findByRole("button", { name: "Firmalar" });
    expect(screen.getByRole("checkbox", { name: "Firmalar öğesini seç" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Firmalar için diğer işlemler" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mülkler" })).toBeTruthy();
    expect(screen.queryByText("Hesaplar")).toBeNull();
    expect(screen.queryByText("Boyut")).toBeNull();
    expect(screen.getAllByText("Yükleyen: Ada").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/şuna göre: Ada/).length).toBeGreaterThan(0);
    const breadcrumb = screen.getByRole("navigation", { name: "İçerik haritası" });
    expect(breadcrumb.textContent).toContain("Uygulamalar");

    const folderSvg = screen
      .getByRole("button", { name: "Firmalar" })
      .closest("li")
      ?.querySelector("svg[fill='currentColor']");
    expect(folderSvg).toBeTruthy();
    expect(folderSvg?.getAttribute("class")).toContain("text-success");

    await user.click(screen.getByRole("button", { name: "Mülkler" }));
    await user.click(await screen.findByRole("button", { name: "Kuzey Villa" }));
    expect(await screen.findByRole("button", { name: "Eklentiler" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Eklentiler" }));
    await screen.findByText("Kullanılabilir öğe yok.");
    await waitFor(() => expect(breadcrumb.textContent).toContain("Mülkler"));
    expect(breadcrumb.textContent).toContain("Eklentiler");
  });
});
