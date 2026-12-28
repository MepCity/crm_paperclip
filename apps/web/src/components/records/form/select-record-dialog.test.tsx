import type { ModuleMetadata, RecordService } from "@crm/core/records";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { SelectRecordDialog } from "./select-record-dialog";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

afterEach(cleanup);

function createMockService(): RecordService {
  const metadata: ModuleMetadata = {
    apiName: "Contacts",
    singularLabel: "Contact",
    pluralLabel: "Contacts",
    businessCardFields: [],
    fields: [
      {
        apiName: "Full_Name",
        label: "Contact Name",
        dataType: "text",
        required: true,
        readOnly: false,
        unique: false,
        massUpdate: false,
        views: { view: true, create: true, edit: true, quickCreate: false },
      },
      {
        apiName: "Email",
        label: "Email",
        dataType: "email",
        required: false,
        readOnly: false,
        unique: false,
        massUpdate: false,
        views: { view: true, create: true, edit: true, quickCreate: false },
      },
      {
        apiName: "Phone",
        label: "Phone",
        dataType: "phone",
        required: false,
        readOnly: false,
        unique: false,
        massUpdate: false,
        views: { view: true, create: true, edit: true, quickCreate: false },
      },
      {
        apiName: "Owner",
        label: "Contact Owner",
        dataType: "ownerlookup",
        required: false,
        readOnly: false,
        unique: false,
        massUpdate: false,
        views: { view: true, create: true, edit: true, quickCreate: false },
      },
    ],
    layout: [],
  };

  const records = [
    {
      id: "c-1",
      fields: {
        Full_Name: "Alice Smith",
        Email: "alice@example.test",
        Phone: "555-0100",
        Owner: "u-1",
      },
    },
    {
      id: "c-2",
      fields: {
        Full_Name: "Bob Jones",
        Email: "bob@example.test",
        Phone: "555-0101",
        Owner: "u-2",
      },
    },
  ];

  return {
    getModule: vi.fn().mockResolvedValue(metadata),
    listViews: vi.fn().mockResolvedValue([
      {
        id: "all",
        name: "All Contacts",
        isDefault: true,
        columns: ["Full_Name", "Email", "Phone", "Owner"],
      },
    ]),
    list: vi.fn().mockImplementation((_module, params) => {
      const filtered = params?.search
        ? records.filter((r) =>
            (r.fields.Full_Name as string).toLowerCase().includes(params.search.toLowerCase()),
          )
        : records;
      return Promise.resolve({ records: filtered, moreRecords: false });
    }),
    count: vi.fn().mockImplementation((_module, params) => {
      const filtered = params?.search
        ? records.filter((r) =>
            (r.fields.Full_Name as string).toLowerCase().includes(params.search.toLowerCase()),
          )
        : records;
      return Promise.resolve(filtered.length);
    }),
  } as unknown as RecordService;
}

test("renders dialog, loads records, selects row, and returns reference on Done", async () => {
  const user = userEvent.setup();
  const service = createMockService();
  const onDone = vi.fn();
  const onCancel = vi.fn();

  render(
    <SelectRecordDialog
      module="Contacts"
      selectedId="c-1"
      recordService={service}
      onDone={onDone}
      onCancel={onCancel}
    />,
  );

  // Assert title after metadata loads
  await waitFor(() => {
    expect(screen.getByText("Choose Contact")).toBeTruthy();
  });

  // Search input is focused
  const searchInput = screen.getByRole("textbox", { name: "Search" });
  expect(document.activeElement).toBe(searchInput);

  // Wait for records to load
  await waitFor(() => {
    expect(screen.getByRole("radio", { name: "Alice Smith" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Bob Jones" })).toBeTruthy();
  });

  const doneButton = screen.getByRole("button", { name: "Done" }) as HTMLButtonElement;
  expect(doneButton.disabled).toBe(true);

  // Click Bob Jones radio
  await user.click(screen.getByRole("radio", { name: "Bob Jones" }));
  expect(doneButton.disabled).toBe(false);

  // Click Done
  await user.click(doneButton);
  expect(onDone).toHaveBeenCalledWith({
    module: "Contacts",
    id: "c-2",
    name: "Bob Jones",
  });
});

test("names its columns in the reader's language", async () => {
  render(
    <LanguageProvider language="tr">
      <SelectRecordDialog
        module="Contacts"
        recordService={createMockService()}
        onDone={vi.fn()}
        onCancel={vi.fn()}
      />
    </LanguageProvider>,
  );
  await screen.findByText("Alice Smith");
  const headers = screen.getAllByRole("columnheader").map((header) => header.textContent);
  expect(headers).toContain("E-posta");
  expect(headers).not.toContain("Email");
});

test("Cancel button closes dialog without calling onDone", async () => {
  const user = userEvent.setup();
  const service = createMockService();
  const onDone = vi.fn();
  const onCancel = vi.fn();

  render(
    <SelectRecordDialog
      module="Contacts"
      recordService={service}
      onDone={onDone}
      onCancel={onCancel}
    />,
  );

  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onCancel).toHaveBeenCalled();
  expect(onDone).not.toHaveBeenCalled();
});

test("searching filters records by query", async () => {
  const user = userEvent.setup();
  const service = createMockService();

  render(
    <SelectRecordDialog
      module="Contacts"
      recordService={service}
      onDone={() => {}}
      onCancel={() => {}}
    />,
  );

  await waitFor(() => {
    expect(screen.getByRole("radio", { name: "Alice Smith" })).toBeTruthy();
  });

  const searchInput = screen.getByRole("textbox", { name: "Search" });
  await user.type(searchInput, "Bob");

  await waitFor(() => {
    expect(screen.queryByRole("radio", { name: "Alice Smith" })).toBeNull();
    expect(screen.getByRole("radio", { name: "Bob Jones" })).toBeTruthy();
  });
});

test("does not choose a result from the previous search while the next answer is pending", async () => {
  const user = userEvent.setup();
  const service = createMockService();
  const list = vi.mocked(service.list).getMockImplementation();
  if (!list) throw new Error("Missing record service implementation");
  const { records } = await list("Contacts", { viewId: "all", page: 1, perPage: 10 });
  const previousName = String(records[0]?.fields.Full_Name);
  const nextName = String(records[1]?.fields.Full_Name);
  let finish = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  vi.mocked(service.list).mockImplementation(async (module, query) => {
    if (query.search !== previousName) await pending;
    return list(module, query);
  });
  const onDone = vi.fn();
  render(
    <SelectRecordDialog
      module="Contacts"
      chrome="observed"
      initialSearch={previousName}
      recordService={service}
      onDone={onDone}
      onCancel={() => {}}
    />,
  );
  const previous = await screen.findByText(previousName);
  const search = screen.getByRole("textbox", { name: "Search by Contact Name" });
  await user.clear(search);
  await user.type(search, nextName);
  await user.keyboard("{Enter}");
  await user.click(previous);
  expect(onDone).not.toHaveBeenCalled();
  finish();
  await user.click(await screen.findByText(nextName));
  expect(onDone).toHaveBeenCalledOnce();
  expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ name: nextName }));
});

test.each(["getModule", "listViews"] as const)(
  "shows a retryable error when %s fails during setup",
  async (method) => {
    const user = userEvent.setup();
    const service = createMockService();
    vi.mocked(service[method]).mockRejectedValueOnce(new Error("Unavailable"));
    render(
      <SelectRecordDialog
        module="Contacts"
        recordService={service}
        onDone={() => {}}
        onCancel={() => {}}
      />,
    );
    await waitFor(() => expect(service[method]).toHaveBeenCalledOnce());
    expect(
      await screen.findByText("Records could not be loaded.", {}, { timeout: 2000 }),
    ).toBeTruthy();
    expect(service.list).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Search" }));
    await screen.findAllByRole("radio");
    expect(service[method]).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Records could not be loaded.")).toBeNull();
  },
);

test("observed chrome paints the reference picker and keeps the footer actions out", async () => {
  const user = userEvent.setup();
  const service = createMockService();
  const onDone = vi.fn();
  const onCancel = vi.fn();

  render(
    <SelectRecordDialog
      module="Contacts"
      recordService={service}
      chrome="observed"
      onDone={onDone}
      onCancel={onCancel}
    />,
  );

  await waitFor(() => {
    expect(screen.getByRole("radio", { name: "Alice Smith" })).toBeTruthy();
  });

  // AF-11.2: the search field is named after the record column.
  expect(screen.getByRole("textbox", { name: "Search by Contact Name" })).toBeTruthy();
  // AF-11.5–AF-11.12: every text header carries its own column-options mark.
  expect(screen.getByRole("button", { name: "Contact Name column options" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Email column options" })).toBeTruthy();
  // AF-11.14/AF-11.15: the name looks like a link but selects; leaving would lose the form.
  expect(screen.queryByRole("link", { name: "Alice Smith" })).toBeNull();
  // AF-11.17/AF-11.18: pagination is a pair of footer arrows.
  expect(screen.getByRole("button", { name: "Previous" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Next" })).toBeTruthy();
  // The observed picker paints no footer actions and no selection summary.
  expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  expect(screen.queryByText("Selected Contact:")).toBeNull();

  // AF-11.1: the header cross dismisses without writing a value.
  await user.click(screen.getByRole("button", { name: "Close" }));
  expect(onCancel).toHaveBeenCalled();
  expect(onDone).not.toHaveBeenCalled();
});

/**
 * A caller may name the observed picker's search field after its own lookup column, which is what
 * the Deals Contact Name picker needs; without an override the record column label still wins.
 */
test("observed chrome takes the search label from the caller when one is given", async () => {
  const service = createMockService();

  render(
    <SelectRecordDialog
      module="Contacts"
      recordService={service}
      chrome="observed"
      searchLabel="Search by Contact Name"
      title="Choose Contact"
      onDone={() => {}}
      onCancel={() => {}}
    />,
  );

  await waitFor(() => {
    expect(screen.getByRole("radio", { name: "Alice Smith" })).toBeTruthy();
  });
  expect(screen.getByRole("dialog", { name: "Choose Contact" })).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Search by Contact Name" })).toBeTruthy();
  expect(screen.getByPlaceholderText("Search by Contact Name")).toBeTruthy();
});

test("observed chrome applies a row selection at once", async () => {
  const user = userEvent.setup();
  const service = createMockService();
  const onDone = vi.fn();

  render(
    <SelectRecordDialog
      module="Contacts"
      recordService={service}
      chrome="observed"
      onDone={onDone}
      onCancel={() => {}}
    />,
  );

  await waitFor(() => {
    expect(screen.getByRole("radio", { name: "Bob Jones" })).toBeTruthy();
  });
  await user.click(screen.getByRole("radio", { name: "Bob Jones" }));
  expect(onDone).toHaveBeenCalledWith({ module: "Contacts", id: "c-2", name: "Bob Jones" });
});

test("observed chrome selects by a click on the record name, once", async () => {
  const user = userEvent.setup();
  const onDone = vi.fn();
  render(
    <SelectRecordDialog
      module="Contacts"
      recordService={createMockService()}
      chrome="observed"
      onDone={onDone}
      onCancel={() => {}}
    />,
  );
  await user.click(await screen.findByText("Alice Smith"));
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledWith({ module: "Contacts", id: "c-1", name: "Alice Smith" });
});

test("observed chrome browses rows with the arrows and applies one with Enter", async () => {
  const user = userEvent.setup();
  const onDone = vi.fn();
  render(
    <SelectRecordDialog
      module="Contacts"
      recordService={createMockService()}
      chrome="observed"
      onDone={onDone}
      onCancel={() => {}}
    />,
  );
  await screen.findByRole("radio", { name: "Alice Smith" });
  await user.click(screen.getByRole("textbox", { name: "Search by Contact Name" }));
  await user.keyboard("{ArrowDown}");
  expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Alice Smith" }));
  await user.keyboard("{ArrowDown}");
  expect(onDone).not.toHaveBeenCalled();
  await user.keyboard("{Enter}");
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledWith({ module: "Contacts", id: "c-2", name: "Bob Jones" });
});

test("Enter in the search takes the only result", async () => {
  const user = userEvent.setup();
  const onDone = vi.fn();
  render(
    <SelectRecordDialog
      module="Contacts"
      recordService={createMockService()}
      chrome="observed"
      onDone={onDone}
      onCancel={() => {}}
    />,
  );
  await screen.findByRole("radio", { name: "Alice Smith" });
  await user.type(screen.getByRole("textbox", { name: "Search by Contact Name" }), "Bob");
  await waitFor(() => expect(screen.queryByText("Alice Smith")).toBeNull());
  await user.keyboard("{Enter}");
  expect(onDone).toHaveBeenCalledWith({ module: "Contacts", id: "c-2", name: "Bob Jones" });
});

test("observed chrome sorts by a column, changes the columns and filters the rows", async () => {
  const user = userEvent.setup();
  const service = createMockService();
  const list = vi.spyOn(service, "list");
  const count = vi.spyOn(service, "count");
  const onDone = vi.fn();
  render(
    <SelectRecordDialog
      module="Contacts"
      recordService={service}
      chrome="observed"
      onDone={onDone}
      onCancel={() => {}}
    />,
  );
  await screen.findByRole("radio", { name: "Alice Smith" });

  await user.click(screen.getByRole("button", { name: "Email column options" }));
  await user.click(await screen.findByRole("menuitemradio", { name: "Sort descending" }));
  await waitFor(() =>
    expect(list).toHaveBeenLastCalledWith(
      "Contacts",
      expect.objectContaining({ sort: { field: "Email", order: "desc" }, page: 1 }),
    ),
  );

  await user.click(screen.getByRole("button", { name: "Table columns" }));
  const columns = await screen.findByRole("dialog", { name: /columns/i });
  await user.click(within(columns).getByRole("checkbox", { name: "Email" }));
  await user.click(within(columns).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByText("alice@example.test")).toBeNull());
  expect(screen.getByText("555-0100")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Filter" }));
  await user.click(await screen.findByRole("checkbox", { name: "Email" }));
  await user.type(screen.getByPlaceholderText("Type here"), "bob");
  await user.click(screen.getByRole("button", { name: "Apply Filter" }));
  const filters = expect.objectContaining({ field: "Email" });
  await waitFor(() =>
    expect(list).toHaveBeenLastCalledWith("Contacts", expect.objectContaining({ filters })),
  );
  expect(count).toHaveBeenLastCalledWith("Contacts", expect.objectContaining({ filters }));
  await user.click(screen.getByRole("checkbox", { name: "Email" }));
  await waitFor(() => expect(list.mock.lastCall?.[1]).not.toHaveProperty("filters"));
  expect(onDone).not.toHaveBeenCalled();
});

test("interim chrome keeps the summary and paints no picker-only marks", async () => {
  const service = createMockService();

  render(
    <SelectRecordDialog
      module="Contacts"
      recordService={service}
      onDone={() => {}}
      onCancel={() => {}}
    />,
  );

  await waitFor(() => {
    expect(screen.getByRole("radio", { name: "Alice Smith" })).toBeTruthy();
  });
  expect(screen.getByText("Selected Contact:")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  expect(screen.queryByRole("button", { name: "New Contact" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Filter" })).toBeNull();
  expect(screen.queryByText("Search by Contact Name")).toBeNull();
  // AF-11.16 belongs to the observed picker only.
  expect(screen.queryByRole("button", { name: "Phone" })).toBeNull();
});

test("observed picker resolves the owner column to the member name and marks a phone cell", async () => {
  const service = createMockService();

  render(
    <SelectRecordDialog
      module="Contacts"
      recordService={service}
      chrome="observed"
      ownerNames={{ "u-1": "Owner One", "u-2": "Owner Two" }}
      onDone={() => {}}
      onCancel={() => {}}
    />,
  );

  await waitFor(
    () => {
      expect(screen.getByRole("radio", { name: "Alice Smith" })).toBeTruthy();
    },
    { timeout: 5000 },
  );
  expect(screen.getByText("Owner One")).toBeTruthy();
  expect(screen.queryByText("u-1")).toBeNull();
  // AF-11.16: one handset per populated phone cell, inert until Activities (M5).
  const handsets = screen.getAllByRole("button", { name: /^Phone$/ });
  expect(handsets).toHaveLength(2);
  expect(handsets[0]?.getAttribute("data-later-module")).toBe("M5");
  expect(handsets[0]?.getAttribute("aria-disabled")).toBe("true");
});

test("switches between the offered modules inside the picker and lists the chosen one", async () => {
  const user = userEvent.setup();
  const service = createMockService();

  render(
    <SelectRecordDialog
      module="Contacts"
      modules={["Contacts", "Leads"]}
      recordService={service}
      onDone={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  await waitFor(() => expect(screen.getByRole("radio", { name: "Alice Smith" })).toBeTruthy());
  await user.click(screen.getByRole("button", { name: /Module/ }));
  await user.click(await screen.findByRole("option", { name: "Leads" }));
  await waitFor(() => expect(service.list).toHaveBeenCalledWith("Leads", expect.anything()));
});

test("multiple selection toggles rows, preserves named references through search, and returns an array", async () => {
  const user = userEvent.setup();
  const onDone = vi.fn();
  render(
    <SelectRecordDialog
      module="Contacts"
      selection="multiple"
      recordService={createMockService()}
      onDone={onDone}
      onCancel={vi.fn()}
    />,
  );
  const alice = await screen.findByRole("checkbox", { name: "Alice Smith" });
  const done = screen.getByRole("button", { name: "Done" }) as HTMLButtonElement;
  expect(done.disabled).toBe(true);
  await user.click(alice);
  await user.click(alice);
  expect(done.disabled).toBe(true);
  await user.click(alice);
  await user.type(screen.getByRole("textbox", { name: "Search" }), "Bob");
  await waitFor(() => expect(screen.queryByRole("checkbox", { name: "Alice Smith" })).toBeNull());
  await user.click(screen.getByRole("checkbox", { name: "Bob Jones" }));
  expect(screen.getByText("2 selected")).toBeTruthy();
  await user.click(done);
  expect(onDone).toHaveBeenCalledWith([
    { module: "Contacts", id: "c-1", name: "Alice Smith" },
    { module: "Contacts", id: "c-2", name: "Bob Jones" },
  ]);
});

test("multiple select-all selects and clears only the visible page", async () => {
  const user = userEvent.setup();
  render(
    <SelectRecordDialog
      module="Contacts"
      selection="multiple"
      selectedIds={["off-page"]}
      recordService={createMockService()}
      onDone={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  await screen.findByRole("checkbox", { name: "Alice Smith" });
  await user.click(screen.getByRole("checkbox", { name: "Select all on this page" }));
  expect(screen.getByText("3 selected")).toBeTruthy();
  await user.click(screen.getByRole("checkbox", { name: "Select all on this page" }));
  expect(screen.getByText("1 selected")).toBeTruthy();
});

test("multiple selection survives pagination and works from the keyboard", async () => {
  const service = createMockService();
  vi.mocked(service.list).mockImplementation(async (_module, query) => ({
    records:
      query.page === 2
        ? [{ id: "c-2", fields: { Full_Name: "Second page" } }]
        : [{ id: "c-1", fields: { Full_Name: "First page" } }],
    moreRecords: query.page !== 2,
    page: query.page,
    perPage: query.perPage,
    sort: { field: "Full_Name", order: "asc" },
  }));
  const user = userEvent.setup();
  const onDone = vi.fn();
  render(
    <SelectRecordDialog
      module="Contacts"
      selection="multiple"
      recordService={service}
      onDone={onDone}
      onCancel={vi.fn()}
    />,
  );
  const first = await screen.findByRole("checkbox", { name: "First page" });
  first.focus();
  await user.keyboard(" ");
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(await screen.findByRole("checkbox", { name: "Second page" }));
  await user.click(screen.getByRole("button", { name: "Previous" }));
  expect(
    ((await screen.findByRole("checkbox", { name: "First page" })) as HTMLInputElement).checked,
  ).toBe(true);
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(onDone).toHaveBeenCalledWith([
    { module: "Contacts", id: "c-1", name: "First page" },
    { module: "Contacts", id: "c-2", name: "Second page" },
  ]);
});

test("initial multiple selection resolves record names and retains them after searching", async () => {
  const user = userEvent.setup();
  const onDone = vi.fn();
  render(
    <SelectRecordDialog
      module="Contacts"
      selection="multiple"
      selectedIds={["c-1"]}
      recordService={createMockService()}
      onDone={onDone}
      onCancel={vi.fn()}
    />,
  );
  await screen.findByRole("checkbox", { name: "Alice Smith" });
  await user.type(screen.getByRole("textbox", { name: "Search" }), "Bob");
  await waitFor(() => expect(screen.queryByRole("checkbox", { name: "Alice Smith" })).toBeNull());
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(onDone).toHaveBeenCalledWith([{ module: "Contacts", id: "c-1", name: "Alice Smith" }]);
});

test("draws a checkbox field as a read-only checkbox, never as text", async () => {
  const service = createMockService();
  const metadata = await service.getModule("Contacts");
  const phone = metadata.fields.find((field) => field.apiName === "Phone");
  if (!phone) throw new Error("Expected the Phone field");
  vi.mocked(service.getModule).mockResolvedValue({
    ...metadata,
    fields: metadata.fields.map((field) =>
      field === phone ? { ...phone, label: "Active", dataType: "boolean" } : field,
    ),
  });
  vi.mocked(service.list).mockResolvedValue({
    records: [
      { id: "c-1", fields: { Full_Name: "Alice Smith", Phone: true } },
      { id: "c-2", fields: { Full_Name: "Bob Jones", Phone: null } },
    ],
    moreRecords: false,
  } as unknown as Awaited<ReturnType<RecordService["list"]>>);
  render(
    <SelectRecordDialog
      module="Contacts"
      recordService={service}
      onDone={() => {}}
      onCancel={() => {}}
    />,
  );
  const boxes = (await screen.findAllByRole("checkbox", { name: "Active" })) as HTMLInputElement[];
  expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([
    [true, true],
    [false, true],
  ]);
  expect(screen.queryByText("true")).toBeNull();
});
