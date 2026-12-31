import type { ModuleMetadata, RecordData } from "@crm/core/records";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type ClientPermissions, PermissionsProvider } from "@/lib/access";
import { render } from "@/test/render";
import { AccountsLinkedContactSummary } from "./accounts-linked-contact-summary";

const api = vi.hoisted(() => ({
  useViews: vi.fn(),
  useModule: vi.fn(),
  useRecordList: vi.fn(),
  useRecordCount: vi.fn(),
  useAllRecordPages: vi.fn(),
}));
vi.mock("@/lib/api/client/hooks", async (original) => ({
  ...(await original<typeof import("@/lib/api/client/hooks")>()),
  ...api,
}));

const filters = { field: "Account_Name", comparator: "equal", value: "account-1" };
const sort = { field: "Created_Time", order: "asc" };
const people = (count: number): RecordData[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `c-${index + 1}`,
    fields: {
      Full_Name: `Person ${index + 1}`,
      Email: `person${index + 1}@example.test`,
      Phone: `555-01${index + 10}`,
      Mobile: `555-02${index + 10}`,
    },
  }));

function answers(records: RecordData[], moreRecords = false) {
  api.useRecordList.mockReturnValue({ data: { records, moreRecords } });
}
const metadata = {
  fields: [{ apiName: "Created_Time", label: "Created Time", dataType: "datetime" }],
} as unknown as ModuleMetadata;

beforeEach(() => {
  cleanup();
  api.useViews.mockReturnValue({ data: [{ id: "all", isDefault: true }] });
  api.useModule.mockReturnValue({ data: metadata, isLoading: false });
  api.useRecordCount.mockReturnValue({ data: undefined });
  api.useAllRecordPages.mockReturnValue({ data: undefined, isFetching: false, isError: false });
  answers([]);
});

const box = (permissions?: ClientPermissions) => {
  const card = (
    <AccountsLinkedContactSummary
      accountRecord={{ id: "account-1", fields: {} }}
      contactRecordPath={(id) => `/contacts/${id}`}
    />
  );
  return permissions ? (
    <PermissionsProvider permissions={permissions}>{card}</PermissionsProvider>
  ) : (
    card
  );
};
const region = () => screen.getByRole("region", { name: "Contacts summary" });

describe("AccountsLinkedContactSummary", () => {
  it("draws nothing without contacts and before the view is known", () => {
    const { container, rerender } = render(box());
    expect(container.firstChild).toBeNull();
    answers(people(1));
    api.useViews.mockReturnValue({ data: undefined });
    rerender(box());
    expect(container.firstChild).toBeNull();
  });

  it("asks for the oldest contact first, and for no count when the page holds everyone", () => {
    answers(people(1));
    render(box());
    expect(api.useRecordList).toHaveBeenLastCalledWith(
      "Contacts",
      { viewId: "all", filters, sort, page: 1, perPage: 10 },
      { enabled: true },
    );
    expect(api.useRecordCount).toHaveBeenLastCalledWith("Contacts", expect.anything(), {
      enabled: false,
    });
  });

  it("leaves the order to the view when the reader cannot see the creation time", () => {
    api.useModule.mockReturnValue({ data: { fields: [] }, isLoading: false });
    answers(people(1));
    render(box());
    expect(api.useRecordList.mock.lastCall?.[1]).not.toHaveProperty("sort");
  });

  it("draws name, e-mail, phone and mobile of the one contact, the numbers as plain text", () => {
    answers(people(1));
    render(box());
    expect(within(region()).getByRole("heading", { name: "Contacts" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Person 1" }).getAttribute("href")).toBe(
      "/contacts/c-1",
    );
    expect(screen.getByText("person1@example.test")).toBeTruthy();
    expect(screen.getByText("555-0110").closest("a, button")).toBeNull();
    expect(screen.getByText("555-0210").closest("a, button")).toBeNull();
    expect(screen.queryByRole("button", { name: /more/ })).toBeNull();
  });

  it("leaves out empty rows and names a contact without a name by its id", () => {
    answers([{ id: "c-9", fields: { Phone: " ", Mobile: null } }]);
    const { container } = render(box());
    expect(screen.getByRole("link", { name: "c-9" })).toBeTruthy();
    expect(container.querySelectorAll(".detail-contact-line")).toHaveLength(0);
  });

  it("shows the first contact and opens all of them, without a way back", async () => {
    const user = userEvent.setup();
    answers(people(4));
    render(box());
    expect(within(region()).getAllByRole("listitem")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "3 more" }));
    expect(within(region()).getAllByRole("listitem")).toHaveLength(4);
    expect(within(region()).queryByRole("button")).toBeNull();
  });

  it("counts and loads the contacts that the first page does not hold", async () => {
    const user = userEvent.setup();
    answers(people(10), true);
    api.useRecordCount.mockReturnValue({ data: 14 });
    const { rerender } = render(box());
    api.useAllRecordPages.mockReturnValue({ data: undefined, isFetching: true, isError: false });
    await user.click(screen.getByRole("button", { name: "13 more" }));
    expect(api.useAllRecordPages).toHaveBeenLastCalledWith(
      "Contacts",
      { viewId: "all", filters, sort, perPage: 100 },
      { enabled: true },
    );
    expect(within(region()).getAllByRole("listitem")).toHaveLength(1);
    api.useAllRecordPages.mockReturnValue({
      data: people(14),
      isFetching: false,
      isError: false,
    });
    rerender(box());
    expect(within(region()).getAllByRole("listitem")).toHaveLength(14);
    expect(screen.queryByRole("button", { name: /more/ })).toBeNull();
  });

  it("says when the rest could not be loaded and tries again", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn();
    answers(people(10), true);
    api.useRecordCount.mockReturnValue({ data: 14 });
    api.useAllRecordPages.mockReturnValue({ isFetching: false, isError: true, refetch });
    render(box());
    await user.click(screen.getByRole("button", { name: "13 more" }));
    expect(screen.getByRole("alert")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "13 more" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("asks for nothing and draws nothing for a reader without the module", () => {
    answers(people(2));
    const { container } = render(
      box({ modules: { Contacts: { view: false } } } as unknown as ClientPermissions),
    );
    expect(container.firstChild).toBeNull();
    expect(api.useRecordList.mock.lastCall?.[2]).toEqual({ enabled: false });
  });

  it("still opens the rest when they could not be counted", async () => {
    const user = userEvent.setup();
    answers(people(10), true);
    api.useRecordCount.mockReturnValue({ data: undefined, isError: true });
    const { rerender } = render(box());
    await user.click(screen.getByRole("button", { name: "More" }));
    api.useAllRecordPages.mockReturnValue({ data: people(11), isFetching: false, isError: false });
    rerender(box());
    expect(within(region()).getAllByRole("listitem")).toHaveLength(11);
    expect(within(region()).queryByRole("button")).toBeNull();
  });

  it("shows masked ways to reach a person as plain text", () => {
    const fields = { Full_Name: "Person 1", Email: "per***************", Phone: "555-****" };
    answers([{ id: "c-1", fields }]);
    render(box());
    for (const mask of [fields.Email, fields.Phone])
      expect(screen.getByText(mask).closest("a, button")).toBeNull();
  });

  it("draws nobody it read before once the server refuses them", async () => {
    const user = userEvent.setup();
    answers(people(10), true);
    api.useAllRecordPages.mockReturnValue({ data: people(11), isFetching: false, isError: true });
    const { container, rerender } = render(box());
    api.useRecordCount.mockReturnValue({ data: 11 });
    rerender(box());
    await user.click(screen.getByRole("button", { name: "10 more" }));
    expect(within(region()).getAllByRole("listitem")).toHaveLength(1);
    api.useRecordList.mockReturnValue({
      data: { records: people(10), moreRecords: true },
      isError: true,
    });
    rerender(box());
    expect(container.firstChild).toBeNull();
  });
});
