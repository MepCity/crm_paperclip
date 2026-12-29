import { readFileSync } from "node:fs";
import { contrast } from "@crm/core/canvas/contrast";
import type { FieldDefinition, FieldValue, RecordData, SortSpec } from "@crm/core/records";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { type ClientPermissions, PermissionsProvider } from "@/lib/access";
import { ApiProvider } from "@/lib/api/client/provider";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { RecordTable, type RecordTableProps } from "./record-table";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

afterEach(cleanup);

const columns: FieldDefinition[] = [
  {
    apiName: "Full_Name",
    views: { view: true, create: false, edit: false, quickCreate: false },
    label: "Name",
    dataType: "text",
    required: false,
    readOnly: false,
    massUpdate: false,
    unique: false,
  },
  {
    apiName: "Email",
    views: { view: true, create: true, edit: true, quickCreate: true },
    label: "Email",
    dataType: "email",
    required: false,
    readOnly: false,
    massUpdate: false,
    unique: false,
  },
  {
    apiName: "Company",
    views: { view: true, create: true, edit: true, quickCreate: true },
    label: "Company",
    dataType: "text",
    required: false,
    readOnly: false,
    massUpdate: false,
    unique: false,
  },
];

function record(id: string, name: string, email: string | null = `${id}@example.org`): RecordData {
  return { id, fields: { Full_Name: name, Email: email, Company: "Example Co" } };
}

function Harness({
  records,
  activitySummaries,
  emptyMessage = "No records found.",
  wrapText = false,
  settings,
  alphabet,
  footer,
  linkFieldLabel,
  sortableFields = new Set(columns.map((field) => field.apiName)),
  onSortChange = () => {},
  extra,
}: {
  records: readonly RecordData[];
  activitySummaries?: RecordTableProps["activitySummaries"];
  emptyMessage?: string;
  wrapText?: boolean;
  settings?: RecordTableProps["settings"];
  alphabet?: RecordTableProps["alphabet"];
  footer?: Partial<RecordTableProps["footer"]>;
  linkFieldLabel?: string;
  sortableFields?: ReadonlySet<string>;
  onSortChange?: (sort: SortSpec) => void;
  extra?: Partial<RecordTableProps>;
}) {
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  return (
    <RecordTable
      columns={columns}
      records={records}
      activitySummaries={activitySummaries}
      linkField="Full_Name"
      linkFieldLabel={linkFieldLabel}
      rowHref={(item) => `/records/${item.id}`}
      selectedIds={selectedIds}
      onSelectedIdsChange={setSelectedIds}
      sortableFields={sortableFields}
      onSortChange={onSortChange}
      alphabet={alphabet}
      wrapText={wrapText}
      emptyMessage={emptyMessage}
      settings={settings}
      format={DEFAULT_FORMAT}
      {...extra}
      footer={{
        total: records.length,
        page: 1,
        pageSize: 10,
        recordCount: records.length,
        moreRecords: false,
        previousHref: null,
        nextHref: null,
        ...footer,
      }}
    />
  );
}

function control() {
  return screen.getByRole("button", { name: "Filter by first letter" });
}

test("exposes the table, column headers and row links", () => {
  render(
    <Harness records={[record("rec-001", "Lead 001"), record("rec-002", "Lead 002", null)]} />,
  );

  expect(screen.getByRole("table", { name: "Records" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Records" })).toBeNull();
  expect(document.querySelector("[data-part=row] [data-part=settings]")).toBeNull();
  expect(document.querySelector("[data-part=settings]")?.textContent).toBe("");
  expect(screen.queryByText("View settings")).toBeNull();
  expect(screen.getByRole("columnheader", { name: "Name" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Email" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Company" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Lead 001" }).getAttribute("href")).toBe(
    "/records/rec-001",
  );
  expect(screen.getByRole("link", { name: "rec-001@example.org" }).getAttribute("href")).toBe(
    "mailto:rec-001@example.org",
  );
  for (const company of screen.getAllByText("Example Co")) {
    expect(company.closest("a")).toBeNull();
  }
  expect(screen.queryByRole("link", { name: "Lead 002" })?.getAttribute("href")).toBe(
    "/records/rec-002",
  );
});

test("selects the page from the header box and one row from its box, including the keyboard", async () => {
  const user = userEvent.setup();
  render(<Harness records={[record("rec-001", "Lead 001"), record("rec-002", "Lead 002")]} />);

  const header = screen.getByRole("checkbox", {
    name: "Select all rows on this page",
  }) as HTMLInputElement;
  const first = screen.getByRole("checkbox", { name: "Select Lead 001" }) as HTMLInputElement;
  const second = screen.getByRole("checkbox", { name: "Select Lead 002" }) as HTMLInputElement;
  expect(header.checked).toBe(false);
  await user.click(first);
  expect(header.indeterminate).toBe(true);
  await user.click(first);
  expect(header.indeterminate).toBe(false);

  header.focus();
  await user.keyboard(" ");
  expect(header.checked).toBe(true);
  expect(first.checked).toBe(true);
  expect(second.checked).toBe(true);

  await user.keyboard(" ");
  expect(header.checked).toBe(false);
  expect(first.checked).toBe(false);
  expect(second.checked).toBe(false);

  // Past the header box come the three column option triggers, then the row boxes.
  await user.tab();
  await user.tab();
  await user.tab();
  await user.tab();
  expect(document.activeElement).toBe(first);
  await user.keyboard(" ");
  expect(first.checked).toBe(true);
  expect(second.checked).toBe(false);
  expect(header.checked).toBe(false);

  await user.click(second);
  expect(header.checked).toBe(true);
});

test("empty state keeps the header and footer, drops the badge and checkboxes, and names the scroller", () => {
  render(<Harness records={[]} emptyMessage="No records found." />);

  expect(screen.getByRole("columnheader", { name: "Name" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "Records" })).toBeTruthy();
  expect(screen.getByText("Total Records")).toBeTruthy();
  expect(screen.getByText("0")).toBeTruthy();
  expect(screen.getByText("No records found.")).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(document.querySelector("[data-part=badge]")).toBeNull();
  expect(document.querySelector("[data-part=range]")).toBeNull();
  expect(document.querySelector("[data-part=previous]")).toBeNull();
  expect(document.querySelectorAll("[data-part=header] [data-part=leading]")).toHaveLength(2);
  const emptyBand = document.querySelector("[data-part=empty]");
  expect(emptyBand?.textContent).toBe("No records found.");
  expect(emptyBand?.closest("table")).toBeNull();
  expect(emptyBand?.parentElement?.getAttribute("data-part")).toBe("card");
  const scroller = document.querySelector("[data-part=card] .overflow-x-auto");
  expect(scroller?.getAttribute("tabindex")).toBe("0");
  expect(scroller?.getAttribute("aria-label")).toBe("Records");
});

test("link cells take the cell's wrap mode instead of forcing their own", () => {
  render(<Harness records={[record("rec-001", "Lead 001")]} wrapText={false} />);
  const truncated = document.querySelector("[data-part=row] [data-part=value]");
  expect(truncated?.className).toContain("truncate");
  const link = truncated?.querySelector("a");
  expect(link?.className).not.toContain("whitespace-normal");
  expect(link?.className).not.toContain("inline-block");
  cleanup();

  render(<Harness records={[record("rec-001", "Lead 001")]} wrapText />);
  const wrapped = document.querySelector("[data-part=row] [data-part=value]");
  expect(wrapped?.className).toContain("whitespace-normal");
  expect(wrapped?.querySelector("a")?.className).toContain("break-words");
});

test("renders the settings slot and keeps selection off the rest of the page", async () => {
  const user = userEvent.setup();
  render(<Harness records={[record("rec-001", "Lead 001")]} settings={<span>Columns</span>} />);

  expect(screen.getByText("Columns")).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: "View settings" })).toBeNull();
  await user.click(screen.getByRole("checkbox", { name: "Select all rows on this page" }));
  expect(screen.queryByRole("toolbar")).toBeNull();
});

test("keeps the header row pinned to the top of the scroller above the body", () => {
  render(<Harness records={[record("rec-001", "Lead 001")]} />);
  const cells = document.querySelectorAll("[data-part=header] > *");
  expect(cells.length).toBeGreaterThan(0);
  for (const cell of cells) expect(cell.className).toContain("sticky top-0");
  const column = document.querySelector("[data-part=header] [data-part=column]");
  const leading = document.querySelector("[data-part=header] [data-part=leading]");
  const bodyLeading = document.querySelector("[data-part=row] [data-part=leading]");
  expect(column?.className).toContain("z-20");
  expect(leading?.className).toContain("z-30");
  expect(bodyLeading?.className).toContain("z-10");
  expect(column?.className).toContain("bg-surface");
});

test("draws the column options trigger only for fields in the sortable set", () => {
  render(
    <Harness
      records={[record("rec-001", "Lead 001")]}
      sortableFields={new Set(["Full_Name", "Company"])}
    />,
  );

  expect(screen.getByRole("button", { name: "Name column options" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Company column options" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Email column options" })).toBeNull();
});

test("gives the name header its own reveal state and keeps ordinary column triggers on hover or focus", () => {
  render(<Harness records={[record("rec-001", "Lead 001")]} />);

  const link = screen.getByRole("button", { name: "Name column options" });
  const company = screen.getByRole("button", { name: "Company column options" });
  expect(link.closest("th")?.hasAttribute("data-name-column")).toBe(true);
  expect(link.closest("th")?.hasAttribute("data-alphabet-active")).toBe(false);
  expect(company.className).toContain("opacity-0");
  expect(company.className).toContain("group-hover/column:opacity-100");
  expect(company.className).toContain("group-focus-within/column:opacity-100");
});

test("opens the menu from the keyboard with Asc then Desc", async () => {
  const user = userEvent.setup();
  render(<Harness records={[record("rec-001", "Lead 001")]} />);

  screen.getByRole("button", { name: "Company column options" }).focus();
  await user.keyboard("{Enter}");

  const items = screen.getAllByRole("menuitem");
  expect(items.map((item) => item.textContent?.trim())).toEqual(["Asc", "Desc"]);
});

test("pins, filters and hides a column from its menu", async () => {
  const user = userEvent.setup();
  const calls = { onPinColumn: vi.fn(), onHideColumn: vi.fn(), onFilterColumn: vi.fn() };
  const open = () => user.click(screen.getByRole("button", { name: "Company column options" }));
  const extra = { ...calls, filterableFields: new Set(["Company"]) };
  const { rerender } = render(<Harness records={[record("rec-001", "Lead 001")]} extra={extra} />);
  for (const [name, called] of [
    ["Pin Column", calls.onPinColumn],
    ["Filter by", calls.onFilterColumn],
    ["Hide Column", calls.onHideColumn],
  ] as const) {
    await open();
    await user.click(screen.getByRole("menuitem", { name }));
    expect(called).toHaveBeenCalledWith("Company");
  }
  rerender(
    <Harness
      records={[record("rec-001", "Lead 001")]}
      extra={{ ...extra, pinnedColumns: ["Company"] }}
    />,
  );
  await open();
  expect(screen.getByRole("menuitem", { name: "Unpin Column" })).toBeTruthy();
  await user.keyboard("{Escape}");
  // A pinned column stands before the others and stays where the list is scrolled.
  const headers = screen.getAllByRole("columnheader").map((cell) => cell.textContent);
  const at = (name: string) => headers.findIndex((text) => text?.includes(name));
  expect(at("Company")).toBeLessThan(at("Name"));
  expect(screen.getByRole("columnheader", { name: /Company/ }).className).toContain("sticky");
});

test("applies the picked order and closes the menu", async () => {
  const user = userEvent.setup();
  const onSortChange = vi.fn();
  render(<Harness records={[record("rec-001", "Lead 001")]} onSortChange={onSortChange} />);

  await user.click(screen.getByRole("button", { name: "Company column options" }));
  await user.click(screen.getByRole("menuitem", { name: "Desc" }));

  expect(onSortChange).toHaveBeenCalledWith({ field: "Company", order: "desc" });
  expect(screen.queryByRole("menuitem")).toBeNull();
});

test("Escape closes the menu and returns focus to the trigger", async () => {
  const user = userEvent.setup();
  const onSortChange = vi.fn();
  render(<Harness records={[record("rec-001", "Lead 001")]} onSortChange={onSortChange} />);

  const trigger = screen.getByRole("button", { name: "Name column options" });
  await user.click(trigger);
  expect(screen.getByRole("menuitem", { name: "Asc" })).toBeTruthy();

  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menuitem")).toBeNull();
  expect(onSortChange).not.toHaveBeenCalled();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

test("no alphabetical control without the alphabet prop", () => {
  render(<Harness records={[record("rec-001", "Lead 001")]} />);
  expect(screen.queryByRole("button", { name: "Filter by first letter" })).toBeNull();
});

test("the alphabetical control sits in the link column header and keeps its name", () => {
  render(
    <Harness
      records={[record("rec-001", "Lead 001")]}
      alphabet={{ value: null, onChange: vi.fn() }}
    />,
  );
  const headers = screen.getAllByRole("columnheader");
  const withControl = headers.filter((header) =>
    within(header).queryByRole("button", { name: "Filter by first letter" }),
  );
  expect(withControl).toHaveLength(1);
  expect(withControl[0]?.getAttribute("aria-label")).toBe("Name");
  expect(control().textContent).toBe("All");
});

test("the alphabetical control shows the chosen letter", () => {
  render(
    <Harness
      records={[record("rec-001", "Lead 001")]}
      alphabet={{ value: "R", onChange: vi.fn() }}
    />,
  );
  expect(control().textContent).toBe("R");
  expect(control().closest("th")?.hasAttribute("data-alphabet-active")).toBe(true);
});

test("picking a letter in the list reports it, All reports null, and the list closes", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <Harness records={[record("rec-001", "Lead 001")]} alphabet={{ value: null, onChange }} />,
  );
  await user.click(control());
  const list = await screen.findByRole("listbox", { name: "Filter by first letter choices" });
  expect(within(list).getAllByRole("option")).toHaveLength(27);
  await user.click(within(list).getByRole("option", { name: "B" }));
  expect(onChange).toHaveBeenCalledWith("B");
  expect(screen.queryByRole("listbox")).toBeNull();

  await user.click(control());
  const reopened = await screen.findByRole("listbox", { name: "Filter by first letter choices" });
  await user.click(within(reopened).getByRole("option", { name: "All" }));
  expect(onChange).toHaveBeenLastCalledWith(null);
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("the empty view keeps the alphabetical control in its header", () => {
  render(<Harness records={[]} alphabet={{ value: "C", onChange: vi.fn() }} />);
  expect(screen.getByRole("columnheader", { name: "Name" })).toBeTruthy();
  expect(control().textContent).toBe("C");
});

test("the record link uses readable ink over the hovered row in both themes", () => {
  const { container } = render(
    <>
      <style>
        {readFileSync("apps/web/src/components/records/list/module-list-page.css", "utf8")}
      </style>
      <Harness records={[record("one", "Lead One")]} />
    </>,
  );
  const link = screen.getByRole("link", { name: "Lead One" });
  const rules = container.querySelector("style")?.sheet?.cssRules ?? [];
  const hover = Array.from(rules).find(
    (rule): rule is CSSStyleRule =>
      rule instanceof CSSStyleRule &&
      rule.selectorText.includes(":hover") &&
      link.matches(rule.selectorText.replace(":hover", "")) &&
      Boolean(rule.style.getPropertyValue("color")),
  );
  const inkToken = hover?.style.getPropertyValue("color").match(/^var\((--[\w-]+)\)$/)?.[1];
  expect(inkToken).toBe("--color-primary-hover");
  const themes = readFileSync("apps/web/src/app/themes.css", "utf8");
  const colors = (token: string) =>
    themes.match(new RegExp(`${token}: light-dark\\((#[\\da-f]{6}), (#[\\da-f]{6})\\)`, "i"));
  const [, lightInk = "", darkInk = ""] = colors(inkToken ?? "") ?? [];
  const [, lightFill = "", darkFill = ""] = colors("--color-surface-selected") ?? [];
  expect(contrast(lightInk, lightFill)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(darkInk, darkFill)).toBeGreaterThanOrEqual(4.5);
});

test("the Turkish alphabetical filter can be clicked without entering its header first", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <LanguageProvider language="tr">
      <style>{readFileSync("apps/web/src/components/records/list/list-chrome.css", "utf8")}</style>
      <Harness records={[]} linkFieldLabel="Kampanya Adı" alphabet={{ value: null, onChange }} />
    </LanguageProvider>,
  );
  const trigger = screen.getByRole("button", { name: "İlk harfe göre filtrele" });
  expect(getComputedStyle(trigger).pointerEvents).toBe("auto");
  expect(getComputedStyle(trigger).position).not.toBe("absolute");
  await user.click(trigger);
  await user.click(await screen.findByRole("option", { name: "Z" }));
  expect(onChange).toHaveBeenCalledWith("Z");
});

test("shows configured linkFieldLabel in link column header, or falls back to metadata label", () => {
  render(<Harness records={[record("rec-001", "Lead 001")]} linkFieldLabel="Lead Name" />);
  expect(screen.getByRole("columnheader", { name: "Lead Name" })).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: "Name" })).toBeNull();
  expect(screen.getByRole("columnheader", { name: "Email" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Company" })).toBeTruthy();

  cleanup();

  render(<Harness records={[record("rec-001", "Lead 001")]} />);
  expect(screen.getByRole("columnheader", { name: "Name" })).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: "Lead Name" })).toBeNull();
  expect(screen.getByRole("columnheader", { name: "Email" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Company" })).toBeTruthy();
});

test("the alphabetical control works alongside linkFieldLabel", () => {
  render(
    <Harness
      records={[record("rec-001", "Lead 001")]}
      linkFieldLabel="Lead Name"
      alphabet={{ value: null, onChange: vi.fn() }}
    />,
  );
  const header = screen.getByRole("columnheader", { name: "Lead Name" });
  expect(within(header).getByRole("button", { name: "Filter by first letter" })).toBeTruthy();
  expect(header.getAttribute("aria-label")).toBe("Lead Name");
});

test("renders a Call control for populated phone cells that opens the Log a Call form", async () => {
  const phoneColumn: FieldDefinition = {
    apiName: "Phone",
    views: { view: true, create: true, edit: true, quickCreate: true },
    label: "Phone",
    dataType: "phone",
    required: false,
    readOnly: false,
    massUpdate: false,
    unique: false,
  };
  render(
    <ApiProvider orgSlug="acme">
      <RecordTable
        columns={[phoneColumn]}
        records={[{ id: "rec-1", fields: { Phone: "555-0100" } }]}
        linkField="Phone"
        rowHref={() => "/records/rec-1"}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
        sortableFields={new Set()}
        onSortChange={vi.fn()}
        wrapText={false}
        emptyMessage="No records"
        phoneCallModule="Accounts"
        format={DEFAULT_FORMAT}
        footer={{
          total: 1,
          page: 1,
          pageSize: 10,
          recordCount: 1,
          moreRecords: false,
          previousHref: null,
          nextHref: null,
        }}
      />
    </ApiProvider>,
  );
  const callBtn = screen.getByRole("button", { name: "Call" });
  expect(callBtn.getAttribute("data-later-module")).toBeNull();
  expect(callBtn.className).toContain("ms-(--size-list-phone-icon-gap)");
  expect(callBtn.className).toContain("data-hovered:text-text");
  expect(callBtn.querySelector("svg")?.getAttribute("class")).toContain(
    "size-(--size-list-phone-icon)",
  );
  fireEvent.click(callBtn);
  expect(push).toHaveBeenCalledWith("/crm/acme/tab/Calls/create");
});

test("renders website cells as links only when linkWebsite is true", () => {
  const websiteColumn: FieldDefinition = {
    apiName: "Website",
    views: { view: true, create: true, edit: true, quickCreate: true },
    label: "Website",
    dataType: "website",
    required: false,
    readOnly: false,
    massUpdate: false,
    unique: false,
  };
  const { unmount } = render(
    <RecordTable
      linkWebsite={true}
      columns={[websiteColumn]}
      records={[{ id: "rec-1", fields: { Website: "https://example.org" } }]}
      linkField="Account_Name"
      rowHref={() => "/records/rec-1"}
      selectedIds={[]}
      onSelectedIdsChange={vi.fn()}
      sortableFields={new Set()}
      onSortChange={vi.fn()}
      wrapText={false}
      emptyMessage="No records"
      format={DEFAULT_FORMAT}
      footer={{
        total: 1,
        page: 1,
        pageSize: 10,
        recordCount: 1,
        moreRecords: false,
        previousHref: null,
        nextHref: null,
      }}
    />,
  );
  const link = screen.getByRole("link", { name: "https://example.org" });
  expect(link.getAttribute("href")).toBe("https://example.org");
  unmount();

  render(
    <RecordTable
      linkWebsite={false}
      columns={[websiteColumn]}
      records={[{ id: "rec-1", fields: { Website: "https://example.org" } }]}
      linkField="Account_Name"
      rowHref={() => "/records/rec-1"}
      selectedIds={[]}
      onSelectedIdsChange={vi.fn()}
      sortableFields={new Set()}
      onSortChange={vi.fn()}
      wrapText={false}
      emptyMessage="No records"
      format={DEFAULT_FORMAT}
      footer={{
        total: 1,
        page: 1,
        pageSize: 10,
        recordCount: 1,
        moreRecords: false,
        previousHref: null,
        nextHref: null,
      }}
    />,
  );
  expect(screen.queryByRole("link", { name: "https://example.org" })).toBeNull();
  expect(screen.getByText("https://example.org")).toBeTruthy();
});

test("omits badge column and pulse button when badgeColumn is false", () => {
  const nameColumn: FieldDefinition = {
    apiName: "Account_Name",
    views: { view: true, create: true, edit: true, quickCreate: true },
    label: "Account Name",
    dataType: "text",
    required: false,
    readOnly: false,
    massUpdate: false,
    unique: false,
  };
  render(
    <RecordTable
      laterInventory={true}
      badgeColumn={false}
      columns={[nameColumn]}
      records={[{ id: "rec-1", fields: { Account_Name: "Acme Corp" } }]}
      linkField="Account_Name"
      rowHref={() => "/records/rec-1"}
      selectedIds={[]}
      onSelectedIdsChange={vi.fn()}
      sortableFields={new Set()}
      onSortChange={vi.fn()}
      wrapText={false}
      emptyMessage="No records"
      format={DEFAULT_FORMAT}
      footer={{
        total: 1,
        page: 1,
        pageSize: 10,
        recordCount: 1,
        moreRecords: false,
        previousHref: null,
        nextHref: null,
      }}
    />,
  );
  expect(document.querySelector("[data-part=badge]")).toBeNull();
  expect(screen.queryByRole("button", { name: "Record activity" })).toBeNull();
  expect(screen.getByRole("checkbox", { name: "Select Acme Corp" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Acme Corp" })).toBeTruthy();
});

test("row hover tools follow rowTools; the edit tool links to the edit page", () => {
  const tools = () =>
    Array.from(document.querySelectorAll("[data-part=row] td button, [data-part=row] td a"))
      .map((node) => node.getAttribute("aria-label"))
      .filter((label) => label && label !== "Select row" && label !== "Record activity");
  const { unmount } = render(
    <Harness records={[record("rec-001", "Lead 001")]} extra={{ laterInventory: true }} />,
  );
  expect(tools()).toEqual(["Record actions", "Notes"]);
  unmount();

  render(
    <Harness
      records={[record("rec-001", "Lead 001")]}
      extra={{
        laterInventory: true,
        rowTools: ["edit", "note", "ellipsis"],
        rowEditHref: (item) => `/records/${item.id}/edit`,
      }}
    />,
  );
  expect(tools()).toEqual(["Edit record", "Notes", "Record actions"]);
  expect(screen.getByRole("link", { name: "Edit record" }).getAttribute("href")).toBe(
    "/records/rec-001/edit",
  );
});

test.each([
  { rowTools: ["edit", "note"] as const, expected: ["Edit record", "Notes"] },
  {
    rowTools: ["edit", "note", "ellipsis"] as const,
    expected: ["Edit record", "Notes", "Record actions"],
  },
])("Activities tool sequence $expected", ({ rowTools, expected }) => {
  render(
    <Harness
      records={[record("rec-001", "Meeting")]}
      extra={{
        laterInventory: true,
        rowTools,
        rowEditHref: (item) => `/records/${item.id}/edit`,
      }}
    />,
  );
  const row = document.querySelector("[data-part=row]") as HTMLElement;
  expect(
    Array.from(row.querySelectorAll("td:first-child [aria-label]"), (node) =>
      node.getAttribute("aria-label"),
    ),
  ).toEqual(expected);
  expect(within(row).getByRole("link", { name: "Edit record" }).getAttribute("href")).toBe(
    "/records/rec-001/edit",
  );
});

test("all-day formatting comes from each row and leaves ordinary lists unchanged", () => {
  const datetime = {
    ...columns[0],
    apiName: "Start_DateTime",
    label: "From",
    dataType: "datetime",
  } as FieldDefinition;
  const rows = [true, false].map((allDay, i) => ({
    id: `row-${i}`,
    fields: {
      Full_Name: `Meeting ${i}`,
      Start_DateTime: "2026-03-01T14:05:00Z",
      All_day: allDay,
    },
  }));
  const { rerender } = render(
    <Harness
      records={rows}
      extra={{
        columns: [columns[0] as FieldDefinition, datetime],
        numericDates: true,
        allDayField: "All_day",
      }}
    />,
  );
  const cells = () =>
    Array.from(document.querySelectorAll("tbody tr td:last-child"), (node) => node.textContent);
  expect(cells()).toEqual(["01.03.2026", "01.03.2026 5:05 PM"]);
  rerender(
    <Harness records={rows} extra={{ columns: [columns[0] as FieldDefinition, datetime] }} />,
  );
  expect(cells()).toEqual(["Mar 1, 2026, 5:05 PM", "Mar 1, 2026, 5:05 PM"]);
});

test("places open activity summaries between selection and record name, with no click action", () => {
  render(
    <Harness
      records={[record("one", "First"), record("two", "Second"), record("three", "Third")]}
      activitySummaries={{
        one: { kind: "task", activityId: "task-one", date: "2026-10-14" },
        two: { kind: "meeting", activityId: "meeting-two", date: null },
      }}
    />,
  );
  const ribbon = screen.getByRole("img", { name: /^Open task, due Oct 14 – / });
  const cell = ribbon.closest("td");
  expect(cell?.dataset.part).toBe("badge");
  expect(cell?.previousElementSibling?.querySelector("input[type=checkbox]")).toBeTruthy();
  expect(cell?.nextElementSibling?.textContent).toBe("First");
  expect(ribbon.hasAttribute("href")).toBe(false);
  expect(ribbon.hasAttribute("tabindex")).toBe(false);
  expect(
    screen.getByRole("img", { name: "Open meeting" }).querySelector("[data-part=date]"),
  ).toBeNull();
  expect(
    screen.getByRole("row", { name: /Third/ }).querySelector("[data-part=activity-ribbon]"),
  ).toBeNull();
});

test("formats timestamp summaries in the configured time zone", () => {
  render(
    <Harness
      records={[record("call", "Caller")]}
      activitySummaries={{
        call: { kind: "call", activityId: "call-one", date: "2026-10-13T22:30:00Z" },
      }}
    />,
  );
  expect(screen.getByRole("img", { name: /^Open call, Oct 14 – / })).toBeTruthy();
});

test("the row more actions open the record's edit and clone forms", async () => {
  const user = userEvent.setup();
  push.mockClear();
  render(
    <RecordTable
      laterInventory
      columns={[]}
      records={[{ id: "rec-7", fields: {} }]}
      linkField="Last_Name"
      rowHref={() => "/crm/acme/tab/Contacts/rec-7"}
      selectedIds={[]}
      onSelectedIdsChange={vi.fn()}
      sortableFields={new Set()}
      onSortChange={vi.fn()}
      wrapText={false}
      emptyMessage="No records"
      format={DEFAULT_FORMAT}
      footer={{
        total: 1,
        page: 1,
        pageSize: 10,
        recordCount: 1,
        moreRecords: false,
        previousHref: null,
        nextHref: null,
      }}
    />,
  );
  const more = screen.getByRole("button", { name: "Record actions" });
  expect(more.getAttribute("aria-disabled")).toBeNull();
  await user.click(more);
  await user.click(await screen.findByRole("menuitem", { name: "Clone" }));
  expect(push).toHaveBeenCalledWith("/crm/acme/tab/Contacts/rec-7/clone");
});

test("a row offers only the tools the reader has a right to", async () => {
  const table = (modules: Record<string, unknown>) =>
    render(
      <PermissionsProvider permissions={{ modules } as unknown as ClientPermissions}>
        <Harness
          records={[record("rec-7", "Rae Doe")]}
          extra={{
            laterInventory: true,
            module: "Calls",
            rowTools: ["edit", "note", "ellipsis"],
            rowEditHref: () => "/e",
          }}
        />
      </PermissionsProvider>,
    );
  table({ Calls: { edit: false, create: false } });
  expect(screen.queryByRole("link", { name: "Edit record" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Record actions" })).toBeNull();
  cleanup();
  table({ Calls: { edit: false, create: true } });
  await userEvent.setup().click(screen.getByRole("button", { name: "Record actions" }));
  expect(await screen.findByRole("menuitem", { name: "Clone" })).toBeTruthy();
  expect(screen.queryByRole("menuitem", { name: "Edit" })).toBeNull();
});

test("wraps cells completely without line clamping, breaks emails anywhere, leaves the salutation out, and styles row hover cells", () => {
  const person = (id: string, name: string, [Salutation, First_Name, Last_Name]: FieldValue[]) => {
    const { fields } = record(id, name, "very-long-address@example-domain.org");
    return { id, fields: { ...fields, Salutation, First_Name, Last_Name } } as RecordData;
  };
  render(
    <Harness
      records={[
        person("rec-1", "Mr. Ada Lovelace", ["Mr.", "Ada", "Lovelace"]),
        person("rec-2", "Demir Ahmet Bay", ["Bay", "Ahmet", "Demir"]),
        person("rec-3", "Deniz Sayın", [null, "Deniz", "Sayın"]),
      ]}
      wrapText
      extra={{ laterInventory: true, module: "Leads" }}
    />,
  );
  expect(screen.getByRole("link", { name: "Ada Lovelace" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Demir Ahmet" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Deniz Sayın" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Mr\./ })).toBeNull();
  const row = document.querySelector("[data-part=row]") as HTMLElement;
  const cells = [...row.querySelectorAll("td")];
  for (const cell of cells) {
    expect(cell.className).toContain("group-hover/row:bg-surface-selected");
  }
  const values = [...row.querySelectorAll("[data-part=value]")];
  expect(values[0]?.className).not.toContain("line-clamp-2");
  expect(values[0]?.className).toContain("break-words");
  expect(values[1]?.className).not.toContain("line-clamp-2");
  expect(values[1]?.className).toContain("break-all");
  expect(values[1]?.firstElementChild?.className).toContain("break-all");
});

test("shows a name without its salutation, in the order of the reader, and keeps such surnames", () => {
  const person = (id: string, Full_Name: string, parts: readonly (string | null)[]) => {
    const [Salutation = null, First_Name = null, Last_Name = null] = parts;
    return { id, fields: { Full_Name, Salutation, First_Name, Last_Name } };
  };
  const shown = (records: readonly RecordData[], format = DEFAULT_FORMAT) => {
    render(<Harness records={records} extra={{ format }} />);
    const names = records.map(({ id }) => {
      const cell = document.querySelector(`[data-part="value"] a[href$="${id}"]`);
      return cell?.textContent;
    });
    cleanup();
    return names;
  };
  expect(
    shown([
      person("p1", "Deniz Sayın", [null, "Deniz", "Sayın"]),
      person("p2", "Deniz Bay", ["-None-", "Deniz", "Bay"]),
      person("p3", "Mr. Deniz Sayın", ["Mr.", "Deniz", "Sayın"]),
      person("p4", "Sayın Deniz Sayın", ["Sayın", "Deniz", "Sayın"]),
    ]),
  ).toEqual(["Deniz Sayın", "Deniz Bay", "Deniz Sayın", "Deniz Sayın"]);
  expect(
    shown([person("p5", "Bay Deniz Bay", ["Bay", "Deniz", "Bay"])], {
      ...DEFAULT_FORMAT,
      nameOrder: "last-first-salutation",
    }),
  ).toEqual(["Bay Deniz"]);
});
