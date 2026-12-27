import { build, field } from "@crm/core/canvas/build";
import type { CanvasView } from "@crm/core/canvas/model";
import type { FieldDefinition, RecordData } from "@crm/core/records";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ViewTypeSwitcher } from "@/components/records/list/view-type-switcher";
import { render } from "@/test/render";
import { CanvasListView } from "./canvas-list-view";
import { type ListCanvas, ListCanvasContext } from "./use-list-canvas";

afterEach(cleanup);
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
    if (style === "table")
      expect(screen.getByRole("columnheader", { name: "Lead Name" })).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /Grace Hopper/ }));
    expect(onSelect).toHaveBeenCalledWith(["1", "2"]);
  },
);

function switcher(over: Partial<ListCanvas>) {
  const canvas: ListCanvas = {
    designs: [design("tile")],
    print: false,
    loading: false,
    active: null,
    pending: false,
    gone: false,
    fields: [],
    choose: vi.fn(),
    save: vi.fn(),
    settingsHref: "/settings",
    ...over,
  };
  const onChange = vi.fn();
  render(
    <ListCanvasContext value={canvas}>
      <ViewTypeSwitcher onPresentationChange={onChange} />
    </ListCanvasContext>,
  );
  return { canvas, onChange, arrow: within(document.body).getByRole("button", { name: /more/i }) };
}

it("offers the designs behind the arrow", async () => {
  const user = userEvent.setup();
  const { canvas, arrow } = switcher({});
  arrow.focus();
  await user.keyboard("{Enter}");
  const menu = screen.getByRole("menu");
  expect(menu.parentElement?.className).toContain("w-(--size-popover-view-types-width)");
  expect(menu.querySelector("[data-focused]")).toBeNull();
  await user.keyboard("{ArrowDown}");
  expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: "Mine" }));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(arrow));
  await user.click(arrow);
  await user.click(screen.getByRole("menuitem", { name: "Mine" }));
  expect(canvas.choose).toHaveBeenCalledWith("d1");
});

it("goes back to the plain list from a design", async () => {
  const user = userEvent.setup();
  const { onChange } = switcher({ active: design("tile") });
  const list = screen.getByRole("button", { name: "List presentation" });
  expect(list.getAttribute("aria-pressed")).toBe("false");
  await user.click(list);
  expect(onChange).toHaveBeenCalledWith("table");
});

it("lists the three kinds without a design too, and forgets a design that is gone", async () => {
  const user = userEvent.setup();
  const { arrow, canvas } = switcher({ designs: [], gone: true });
  expect(canvas.save).toHaveBeenCalledWith("");
  await user.click(arrow);
  expect(screen.getAllByRole("menuitem").map((row) => row.textContent)).toEqual([
    "Custom List View",
    "Tile View",
    "Table View",
  ]);
});
