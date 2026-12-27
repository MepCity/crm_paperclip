// @vitest-environment jsdom
import { fixtureMetadataBaselines } from "@crm/core/records/fixture/metadata-projection";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { standardLists } from "../standard-lists";
import { DataModelScreen } from "./data-model-screen";
import {
  buildModel,
  type ConnectionKind,
  type EntityKind,
  type ModelModule,
  modelField,
} from "./model";

const { router, saved } = vi.hoisted(() => ({
  router: { push: vi.fn(), refresh: vi.fn() },
  saved: [] as { text: Promise<string>; name: string }[],
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/lib/save-blob", () => ({
  saveBlob: (blob: Blob, name: string) => saved.push({ text: blob.text(), name }),
}));
beforeEach(() => {
  saved.length = 0;
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});
afterEach(cleanup);

/** The modules of the application, one that somebody made and its fields that lead elsewhere. */
const modules: ModelModule[] = [
  ...fixtureMetadataBaselines().map(({ apiName, fields }) => ({
    apiName,
    fields: fields.map(modelField),
  })),
  {
    apiName: "CustomModule1",
    fields: [
      { apiName: "Name", label: "=Name <b>", type: "Single Line", required: true },
      { apiName: "Deal", label: "Main deal", type: "Lookup", custom: true, targets: ["Deals"] },
      {
        ...{ apiName: "Partners", label: "Partners", type: "Multi-Select Lookup", custom: true },
        ...{ targets: ["Accounts"], multiple: true },
      },
      {
        ...{ apiName: "Rooms", label: "Rooms", type: "Subform", custom: true },
        columns: [
          {
            apiName: "Seller",
            label: "Seller",
            type: "Lookup",
            custom: true,
            targets: ["Vendors"],
          },
        ],
      },
    ],
  },
];

describe("the model behind the page", () => {
  const model = buildModel(modules, standardLists);
  const kindOf = (id: string) => model.entities.find((entity) => entity.id === id)?.kind;
  const kinds = (from: string, to: string): ConnectionKind[] =>
    model.connections.filter((c) => c.from === from && c.to === to).map(({ kind }) => kind);

  it("knows every kind of entity", () => {
    const expected: Record<string, EntityKind> = {
      Leads: "system",
      CustomModule1: "made",
      "CustomModule1.Rooms": "subform",
      "Quotes.Quoted_Items": "subform",
      Contact_Roles: "linking",
      DealHistory: "history",
      Notes: "attached",
    };
    for (const [id, kind] of Object.entries(expected)) expect(kindOf(id), id).toBe(kind);
  });

  it("knows every kind of connection", () => {
    expect(kinds("CustomModule1", "Deals")).toEqual(["lookup"]);
    expect(kinds("CustomModule1", "Accounts")).toEqual(["multiLookup"]);
    expect(kinds("CustomModule1", "CustomModule1.Rooms")).toEqual(["subform"]);
    expect(kinds("CustomModule1.Rooms", "Vendors")).toEqual(["lookup"]);
    expect(kinds("Quotes.Quoted_Items", "Products")).toEqual(["lookup"]);
    expect(kinds("Leads", "Products")).toEqual(["manyToMany"]);
    // A lookup that can name several modules is one connection to each.
    expect(kinds("Tasks", "Deals")).toEqual(["lookup"]);
    expect(kinds("Contacts", "Contacts")).toEqual(["lookup"]);
  });

  it("joins a related list to the field that fills it", () => {
    const deals = model.connections.find((c) => c.from === "Deals" && c.to === "Contacts");
    expect(deals?.field?.apiName).toBe("Contact_Name");
    expect(deals?.lists).toEqual([{ id: "deals", title: "Deals", on: "Contacts" }]);
    // Every connection but these is made by a field.
    for (const { kind, field } of model.connections)
      expect(field === null).toBe(kind === "manyToMany" || kind === "list");
  });

  it("keeps ids apart and points only to entities it has", () => {
    const ids = new Set(model.entities.map(({ id }) => id));
    expect(ids.size).toBe(model.entities.length);
    expect(new Set(model.connections.map(({ id }) => id)).size).toBe(model.connections.length);
    for (const { from, to } of model.connections) expect(ids.has(from) && ids.has(to)).toBe(true);
  });
});

const open = (address = "?view=map", language: "en" | "tr" = "en") => {
  window.history.replaceState(null, "", `/${address}`);
  return render(
    <LanguageProvider language={language}>
      <DataModelScreen orgSlug="acme" modules={modules} />
    </LanguageProvider>,
  );
};
const box = (name: RegExp) => screen.getByRole("button", { name });

describe("the page", () => {
  it("starts with an introduction and draws the model on request", async () => {
    open("");
    const intro = screen.getByRole("region", { name: "Data Model" });
    expect(intro.querySelector('svg[aria-hidden="true"]')?.getAttribute("width")).toBe("330");
    expect(screen.queryByRole("region", { name: "Map of the data model" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Create Model" }));
    expect(screen.getByRole("region", { name: "Map of the data model" })).toBeTruthy();
    expect(window.location.search).toBe("?view=map");
  });

  it("shows an entity with its fields, its connections and links to the settings", async () => {
    open();
    fireEvent.click(box(/^CustomModule1s?, Module you made, 4 fields/));
    const panel = screen.getByRole("complementary", { name: /^Details of/ });
    expect(within(panel).getByRole("link", { name: "Edit fields" }).getAttribute("href")).toBe(
      "/crm/acme/settings/modules/CustomModule1/fields",
    );
    expect(within(panel).getByRole("link", { name: "Main deal" }).getAttribute("href")).toBe(
      "/crm/acme/settings/modules/CustomModule1/fields?field=Deal",
    );
    await userEvent.click(within(panel).getByRole("button", { name: /to Deals.*Main deal/ }));
    const details = screen.getByRole("complementary", { name: "Details of the connection" });
    expect(within(details).getAllByText("Lookup", { selector: "dd" })).toHaveLength(2);
    expect(within(details).getByRole("link", { name: "Edit the field" })).toBeTruthy();
    await userEvent.click(within(details).getByRole("button", { name: "Deals" }));
    expect(screen.getByRole("complementary", { name: "Details of Deals" })).toBeTruthy();
  });

  it("says that a connection of the application cannot be changed", async () => {
    open("?view=list");
    const row = screen
      .getAllByRole("row")
      .find((item) => within(item).queryByText("Price_Books", { selector: "span" }));
    if (!row) throw new Error("No price books");
    await userEvent.click(
      within(row).getAllByRole("button", { name: /Linked records/ })[0] as HTMLElement,
    );
    const details = screen.getByRole("complementary", { name: "Details of the connection" });
    expect(within(details).queryByRole("link")).toBeNull();
    expect(within(details).getByText(/cannot be changed/)).toBeTruthy();
  });

  it("finds a module by one of its fields and shows it alone with its neighbours", async () => {
    open();
    await userEvent.type(screen.getByRole("searchbox"), "main deal");
    const list = screen.getByRole("complementary", { name: "Entities" });
    expect(within(list).getAllByRole("checkbox", { name: /^Show Custom/ })).toHaveLength(1);
    await userEvent.click(within(list).getByRole("checkbox", { name: /^Show Custom/ }));
    const shown = () =>
      [...document.querySelectorAll("[data-entity]")].map((item) =>
        item.getAttribute("data-entity"),
      );
    expect(new Set(shown())).toEqual(
      new Set(["Accounts", "Deals", "CustomModule1", "CustomModule1.Rooms"]),
    );
    expect(window.location.search).toBe("?view=map&focus=CustomModule1");
    await userEvent.click(screen.getByRole("checkbox", { name: "Show connected ones too" }));
    expect(shown()).toEqual(["CustomModule1"]);
    await userEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(shown().length).toBeGreaterThan(3);
  });

  it("works with the keyboard", async () => {
    open("?view=map&focus=CustomModule1");
    const map = document.querySelector("[data-model-map]") as HTMLElement;
    const stops = () => map.querySelectorAll('[data-entity][tabindex="0"]');
    expect(stops()).toHaveLength(1);
    const first = stops()[0] as HTMLElement;
    first.focus();
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"])
      fireEvent.keyDown(document.activeElement ?? map, { key });
    await waitFor(() => expect(document.activeElement).not.toBe(first));
    expect(stops()).toHaveLength(1);
    expect(document.activeElement).toBe(stops()[0]);
    const zoom = () => map.querySelector("[data-zoom]")?.textContent;
    const before = zoom();
    fireEvent.keyDown(document.activeElement ?? map, { key: "-" });
    expect(zoom()).not.toBe(before);
    fireEvent.keyDown(document.activeElement ?? map, { key: "0" });
    expect(zoom()).toBe(before);
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("complementary", { name: /^Details of/ })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? map, { key: "Escape" });
    expect(screen.queryByRole("complementary", { name: /^Details of/ })).toBeNull();
  });

  it("writes files that hold what is shown and start no formula", async () => {
    open("?view=map&focus=CustomModule1");
    for (const name of ["Drawing (SVG)", "Fields (CSV)", "Connections (CSV)"]) {
      await userEvent.click(screen.getByRole("button", { name: "Export" }));
      await userEvent.click(screen.getByRole("menuitem", { name }));
    }
    expect(saved.map(({ name }) => name)).toEqual([
      "data-model.svg",
      "data-model-fields.csv",
      "data-model-connections.csv",
    ]);
    const [svg = "", fields = "", connections = ""] = await Promise.all(
      saved.map(({ text }) => text),
    );
    const drawing = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(drawing.querySelector("parsererror")).toBeNull();
    expect(drawing.querySelectorAll("g")).toHaveLength(4);
    expect(fields).toContain("'=Name <b>");
    expect(fields).not.toMatch(/(^|[,\n"])=Name/);
    expect(connections).toContain("Main deal,Deal");
    expect(connections).not.toContain("Leads");
  });

  it("speaks Turkish", async () => {
    open("?view=map", "tr");
    expect(screen.getByRole("button", { name: /^Firmalar, Sistem modülü, 53 alan/ })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Liste" }));
    expect(screen.getByRole("columnheader", { name: "Bağlantılar" })).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "Teklifler: Fiyat Teklifi Verilen Öğeler" }).length,
    ).toBeGreaterThan(0);
  });

  it("reads the modules again", async () => {
    open();
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(router.refresh).toHaveBeenCalledOnce();
  });
});
