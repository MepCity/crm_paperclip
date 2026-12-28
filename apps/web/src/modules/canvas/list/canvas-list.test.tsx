import { build, field } from "@crm/core/canvas/build";
import type { CanvasView } from "@crm/core/canvas/model";
import type { FieldDefinition, RecordData } from "@crm/core/records";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ViewTypeSwitcher } from "@/components/records/list/view-type-switcher";
import type { ListPresentation } from "@/components/records/presentations/presentation";
import { LanguageProvider } from "@/i18n/client-provider";
import {
  PreferenceProvider,
  readStoredPreference,
  resetPreferenceStoreForTests,
} from "@/lib/preferences";
import { render } from "@/test/render";
import { CanvasListToolbar } from "./canvas-list-toolbar";
import { CanvasListView } from "./canvas-list-view";
import { listCanvasPreference } from "./choice-cookie";
import { ListCanvasContext, useListCanvas } from "./use-list-canvas";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetPreferenceStoreForTests();
  localStorage.clear();
});
const fields = [
  { apiName: "Full_Name", label: "Lead Name", dataType: "text" },
  { apiName: "Email", label: "Email", dataType: "email" },
] as unknown as FieldDefinition[];
const records = [
  { id: "1", fields: { Full_Name: "Ada Lovelace", Email: "ada@example.test" } },
  { id: "2", fields: { Full_Name: "Grace Hopper", Email: null } },
] as RecordData[];
const design = (listStyle: CanvasView["listStyle"]): CanvasView => ({
  id: "d1",
  name: "Mine",
  readyKey: null,
  listStyle,
  definition: build(
    { gap: 4, maxWidth: null },
    listStyle === "table"
      ? [{ type: "column", children: [field("Full_Name"), field("Email", { label: "top" })] }]
      : [field("Full_Name"), field("Email", { label: "top" })],
    [
      {
        id: "pr1",
        name: "Only Ada",
        active: true,
        effect: { kind: "hide" },
        targets: listStyle === "table" ? ["p3"] : ["p2"],
        criteria: { field: "Full_Name", comparator: "contains", value: "Grace" } as never,
      },
    ],
  ),
});
const footer = {
  page: 1,
  pageSize: 10,
  totalCount: 2,
} as unknown as Parameters<typeof CanvasListView>[0]["footer"];

it.each(["custom", "tile", "table"] as const)(
  "draws every record of a %s list by the design",
  async (style) => {
    const onSelect = vi.fn();
    render(
      <CanvasListView
        label="Leads"
        design={design(style)}
        fields={fields}
        records={records}
        linkField="Full_Name"
        recordHref={(id) => `/lead/${id}`}
        selectedIds={["1"]}
        onSelectedIdsChange={onSelect}
        ownerNames={{}}
        format={{ locale: "en", timeZone: "UTC" } as never}
        emptyMessage="Nothing"
        footer={footer}
      />,
    );
    expect(screen.getByRole("link", { name: "Ada Lovelace" }).getAttribute("href")).toBe("/lead/1");
    expect(screen.getByText("ada@example.test")).toBeTruthy();
    // The rule hides the address of the second record only.
    expect(document.querySelectorAll('[data-label="top"]')).toHaveLength(1);
    if (style === "table") {
      const header = screen.getByRole("columnheader", { name: "Lead Name" });
      const table = screen.getByRole("table", { name: "Leads" });
      expect(header.hasAttribute("data-list-open-column")).toBe(true);
      expect(table.hasAttribute("data-phone-column-order")).toBe(true);
      expect(
        table.querySelectorAll('tbody [data-list-open-column] a[href^="/lead/"]'),
      ).toHaveLength(records.length);
    }
    fireEvent.click(screen.getByRole("checkbox", { name: /Grace Hopper/ }));
    expect(onSelect).toHaveBeenCalledWith(["1", "2"]);
  },
);

const readyTile = { ...design("tile"), id: "ready-tile", readyKey: "Leads:tile" };
const savedTile = { ...design("tile"), id: "saved-tile" };
const readyTable = { ...design("table"), id: "ready-table", readyKey: "Leads:table" };
const scope = { orgSlug: "list-views", userId: "reader" };

function Switcher() {
  const [presentation, setPresentation] = useState<ListPresentation>("table");
  const canvas = useListCanvas(scope.orgSlug, "Leads", presentation === "table");
  const choose = (id: string | null) => {
    canvas.save(id ?? "");
    setPresentation("table");
  };
  return (
    <ListCanvasContext value={{ ...canvas, choose }}>
      <ViewTypeSwitcher
        presentation={presentation}
        onPresentationChange={(next) => {
          canvas.save("");
          setPresentation(next);
        }}
      />
      {canvas.active ? (
        <CanvasListToolbar
          active={canvas.active}
          designs={canvas.designs}
          moduleLabel="Test Module"
          selection={{ ids: [], selected: [], onChange: () => {} }}
          pagination={{ value: 30, onChange: () => {} }}
          onDesign={choose}
        />
      ) : null}
    </ListCanvasContext>
  );
}

async function switcher(designs: readonly CanvasView[], userId = scope.userId) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ designs })),
  );
  const client = new QueryClient();
  const rendered = render(
    <QueryClientProvider client={client}>
      <PreferenceProvider orgSlug={scope.orgSlug} userId={userId}>
        <LanguageProvider language="tr">
          <Switcher />
        </LanguageProvider>
      </PreferenceProvider>
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(client.getQueryState(["canvas", scope.orgSlug, "lists", "Leads"])?.status).toBe(
      "success",
    ),
  );
  return { ...rendered, client, arrow: screen.getByRole("button", { name: "Diğer görünümler" }) };
}

it("opens a prepared kind directly, remembers the last design of that kind and isolates users", async () => {
  const user = userEvent.setup();
  const designs = [savedTile, readyTile, readyTable];
  const { arrow, unmount } = await switcher(designs);
  arrow.focus();
  await user.keyboard("{Enter}");
  const opened = screen.getByRole("menu", { name: "Diğer görünümler" });
  expect(opened.parentElement?.className).toContain("w-(--size-popover-view-types-width)");
  expect(opened.querySelector("[data-focused]")).toBeNull();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(arrow));
  await user.click(arrow);
  const menu = within(screen.getByRole("menu"));
  expect(menu.getAllByRole("menuitem").map((row) => row.textContent)).toEqual([
    "Özel Liste Görünümü",
    "Kutucuk Görünümü",
    "Tablo Görünümü",
  ]);
  expect(
    menu.getByRole("menuitem", { name: "Özel Liste Görünümü" }).getAttribute("aria-disabled"),
  ).toBe("true");
  await user.click(menu.getByRole("menuitem", { name: "Kutucuk Görünümü" }));
  const picker = screen.getByRole<HTMLSelectElement>("combobox", { name: "Tasarlanmış listeler" });
  expect(picker.value).toBe(readyTile.id);
  expect(
    within(picker).getByRole("option", { name: "Test Module - Kutucuk Görünümü" }),
  ).toBeTruthy();
  await user.selectOptions(picker, savedTile.id);
  expect(picker.value).toBe(savedTile.id);
  await user.click(arrow);
  await user.click(screen.getByRole("menuitem", { name: "Tablo Görünümü" }));
  expect(picker.value).toBe(readyTable.id);

  unmount();
  const samePerson = await switcher(designs);
  expect(await screen.findByRole("button", { name: "Tablo Görünümü", pressed: true })).toBeTruthy();
  samePerson.arrow.focus();
  await user.keyboard("{Enter}");
  await user.click(screen.getByRole("menuitem", { name: "Kutucuk Görünümü" }));
  expect(
    screen.getByRole<HTMLSelectElement>("combobox", { name: "Tasarlanmış listeler" }).value,
  ).toBe(savedTile.id);
  samePerson.unmount();

  const otherPerson = await switcher(designs, "other-reader");
  await user.click(otherPerson.arrow);
  await user.click(screen.getByRole("menuitem", { name: "Kutucuk Görünümü" }));
  expect(
    screen.getByRole<HTMLSelectElement>("combobox", { name: "Tasarlanmış listeler" }).value,
  ).toBe(readyTile.id);
});

it("promotes the active design to the sixth position and opens split from the overflow", async () => {
  const user = userEvent.setup();
  const { arrow } = await switcher([readyTile]);
  await user.click(arrow);
  await user.click(screen.getByRole("menuitem", { name: "Kutucuk Görünümü" }));
  const switcherButtons = screen.getAllByRole("button", { pressed: true });
  expect(switcherButtons).toHaveLength(1);
  expect(switcherButtons[0]?.nextElementSibling).toBe(arrow);
  expect(arrow.parentElement?.querySelectorAll("button")[5]).toBe(switcherButtons[0]);
  await user.click(arrow);
  await user.click(screen.getByRole("menuitem", { name: "Bölünmüş Görünüm" }));
  expect(screen.getByRole("button", { name: "Bölünmüş görünüm", pressed: true })).toBeTruthy();
  expect(screen.queryByRole("combobox", { name: "Tasarlanmış listeler" })).toBeNull();
});

it("forgets a disabled selected design and goes back to the plain list", async () => {
  const user = userEvent.setup();
  const { client, arrow } = await switcher([readyTile]);
  await user.click(arrow);
  await user.click(screen.getByRole("menuitem", { name: "Kutucuk Görünümü" }));
  const list = screen.getByRole("button", { name: "Liste görünümü" });
  expect(list.getAttribute("aria-pressed")).toBe("false");
  await user.click(list);
  expect(list.getAttribute("aria-pressed")).toBe("true");
  await user.click(arrow);
  await user.click(screen.getByRole("menuitem", { name: "Kutucuk Görünümü" }));
  client.setQueryData(["canvas", scope.orgSlug, "lists", "Leads"], { designs: [] });
  await waitFor(() =>
    expect(readStoredPreference(scope, listCanvasPreference("Leads"), "")).toBe(""),
  );
  expect(list.getAttribute("aria-pressed")).toBe("true");
});
