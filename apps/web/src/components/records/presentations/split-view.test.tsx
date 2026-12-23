import type { FieldDefinition } from "@crm/core/records";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { SplitView, type SplitViewProps } from "./split-view";

afterEach(cleanup);

const field = (apiName: string): FieldDefinition => ({
  apiName,
  label: apiName,
  dataType: "text",
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: false,
  views: { view: true, create: true, edit: true, quickCreate: false },
});
const props = (): SplitViewProps => ({
  label: "Vendors",
  columns: ["Vendor_Name", "City", "Street", "Country"].map(field),
  records: ["a", "b"].map((id) => ({
    id,
    fields: { Vendor_Name: `Vendor ${id}`, City: `City ${id}`, Street: "Road", Country: "Far" },
  })),
  linkField: "Vendor_Name",
  openId: null,
  onOpen: vi.fn(),
  renderRecord: (id) => <p>Record {id}</p>,
  selectedIds: ["b"],
  onSelectedIdsChange: vi.fn(),
  ownerNames: {},
  format: DEFAULT_FORMAT,
  emptyMessage: "No Vendors",
  footer: {
    total: 2,
    page: 1,
    pageSize: 30,
    recordCount: 2,
    moreRecords: false,
    previousHref: null,
    nextHref: null,
  },
});

test("the first record of the page is open until another one is chosen", async () => {
  const input = props();
  const { rerender } = render(<SplitView {...input} />);
  expect(screen.getByText("Record a")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Vendor b" }));
  expect(input.onOpen).toHaveBeenCalledWith("b");
  rerender(<SplitView {...input} openId="b" />);
  expect(screen.getByText("Record b")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Vendor b" }).getAttribute("aria-current")).toBe(
    "true",
  );
  // A record that left the page, by a filter or by being deleted.
  rerender(<SplitView {...input} openId="gone" />);
  expect(screen.getByText("Record a")).toBeTruthy();
});

test("a row shows the name and two columns, and is ticked for mass actions", async () => {
  const input = props();
  render(<SplitView {...input} />);
  const row = screen.getAllByRole("listitem")[0] as HTMLElement;
  expect(within(row).getByText("City a")).toBeTruthy();
  expect(within(row).getByText("Road")).toBeTruthy();
  expect(within(row).queryByText("Far")).toBeNull();
  await userEvent.click(within(row).getByRole("checkbox"));
  expect(input.onSelectedIdsChange).toHaveBeenLastCalledWith(["b", "a"]);
  await userEvent.click(screen.getByRole("checkbox", { name: "Select all rows on this page" }));
  expect(input.onSelectedIdsChange).toHaveBeenLastCalledWith(["a", "b"]);
});
