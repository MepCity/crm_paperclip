import { randomUUID } from "node:crypto";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type FormEvent, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { type ClientPermissions, PermissionsProvider } from "@/lib/access";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { FieldInput } from "./field-input";
import { validateRecordForm } from "./form-validation";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const field: FieldDefinition = {
  apiName: "Account_Name",
  label: "Account Name",
  dataType: "lookup",
  lookup: { module: "Accounts" },
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: false,
  views: { view: true, create: true, edit: true, quickCreate: false },
};

let service: ReturnType<typeof createFixtureRecordService>;
let current: FieldValue;
let ids: Record<string, string>;

function Harness() {
  const [value, setValue] = useState<FieldValue>(null);
  current = value;
  return (
    <>
      <FieldInput field={field} value={value} onChange={setValue} recordService={service} />
      <button type="button">Elsewhere</button>
    </>
  );
}

beforeEach(async () => {
  service = createFixtureRecordService({
    orgId: randomUUID(),
    orgSlug: "lookup",
    orgName: "Lookup",
    userId: "u",
    role: "admin",
  });
  ids = {};
  for (const name of ["Zirve Yapi", "Zirve Beton", "Marmara Cam"])
    ids[name] = (await service.create("Accounts", { Account_Name: name })).id;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const entry = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Account Name" });

test("opens on empty focus, highlights the first record, and offers the same rows after clearing", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  expect(screen.queryByRole("listbox")).toBeNull();
  await user.tab();
  const options = await screen.findAllByRole("option");
  expect(entry()).toBe(document.activeElement);
  expect(options).toHaveLength(10);
  expect(options[0]?.getAttribute("aria-selected")).toBe("true");
  expect(entry().getAttribute("aria-activedescendant")).toBe(options[0]?.id);
  const initial = options.map((option) => option.getAttribute("aria-label"));
  await user.type(entry(), "Marmara");
  expect(await screen.findByRole("option", { name: "Marmara Cam" })).toBeTruthy();
  await user.clear(entry());
  expect(
    (await screen.findAllByRole("option")).map((option) => option.getAttribute("aria-label")),
  ).toEqual(initial);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(entry()).toBe(document.activeElement);
});

test("reports a failed search only after the current request settles", async () => {
  const user = userEvent.setup();
  let rejectRequest = (_error: Error) => {};
  const answer = new Promise<never>((_resolve, reject) => {
    rejectRequest = reject;
  });
  const list = service.list.bind(service);
  const request = vi
    .spyOn(service, "list")
    .mockImplementation((module, query) =>
      query.search === "Unknown" ? answer : list(module, query),
    );
  render(<Harness />);
  await user.type(entry(), "Unknown");
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      "Accounts",
      expect.objectContaining({ search: "Unknown" }),
    ),
  );
  expect(screen.getByText("Loading…")).toBeTruthy();
  expect(screen.queryByText("No records found.")).toBeNull();
  rejectRequest(new Error("Unavailable"));
  expect(await screen.findByText("Records could not be loaded.")).toBeTruthy();
  expect(screen.queryByText("No records found.")).toBeNull();
});

test("reopening an empty lookup waits for current rows before Enter can select", async () => {
  const user = userEvent.setup();
  const list = service.list.bind(service);
  const request = vi.spyOn(service, "list");
  render(<Harness />);
  await user.tab();
  const first = (await screen.findAllByRole("option"))[0];
  if (!first) throw new Error("Missing initial suggestion");
  const oldName = first.getAttribute("aria-label");
  const oldId = (await list("Accounts", { viewId: "all-accounts", page: 1, perPage: 10 }))
    .records[0]?.id;
  if (!oldId) throw new Error("Missing initial record");
  await user.click(screen.getByRole("button", { name: "Elsewhere" }));
  await service.delete("Accounts", [oldId]);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  request.mockImplementationOnce(async (module, query) => {
    await pending;
    return list(module, query);
  });
  await user.click(entry());
  await user.keyboard("{Enter}");
  expect(current).toBeNull();
  expect(screen.getByText("Loading…")).toBeTruthy();
  expect(screen.queryAllByRole("option")).toHaveLength(0);
  finish();
  const options = await screen.findAllByRole("option");
  expect(options.some((option) => option.getAttribute("aria-label") === oldName)).toBe(false);
  await user.keyboard("{Enter}");
  expect(current).toMatchObject({ name: options[0]?.getAttribute("aria-label") });
});

test.each(["click", "Enter"] as const)(
  "ignores %s on a prior suggestion during the text change",
  async (action) => {
    const user = userEvent.setup();
    const change = vi.fn();
    let previous: HTMLElement | undefined;
    function InterleavedLookup() {
      const [value, setValue] = useState<FieldValue>(null);
      return (
        <FieldInput
          field={field}
          value={value}
          recordService={service}
          onChange={(next) => {
            change(next);
            setValue(next);
            if (!previous || next !== "zirve") return;
            if (action === "click") fireEvent.click(previous);
            else fireEvent.keyDown(entry(), { key: "Enter" });
          }}
        />
      );
    }

    render(<InterleavedLookup />);
    await user.type(entry(), "Marmara");
    previous = await screen.findByRole("option", { name: "Marmara Cam" });
    act(() => fireEvent.change(entry(), { target: { value: "zirve" } }));
    expect(change).toHaveBeenLastCalledWith("zirve");
    expect(await screen.findByRole("option", { name: "Zirve Yapi" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Marmara Cam" })).toBeNull();
  },
);

test("ranks prefixes and links a unique exact name after blur beyond a page of matches", async () => {
  const user = userEvent.setup();
  const { id } = await service.create("Accounts", { Account_Name: "Kuzey Cam" });
  for (let index = 0; index < 16; index++)
    await service.create("Accounts", { Account_Name: `Ticaret Kuzey Cam ${index}` });
  render(<Harness />);
  await user.type(entry(), "Kuzey");
  const options = await screen.findAllByRole("option");
  expect(options).toHaveLength(10);
  expect(options[0]?.getAttribute("aria-label")).toBe("Kuzey Cam");
  for (let index = 0; index < 12; index++)
    await service.create("Accounts", { Account_Name: "Kuzey Çam" });
  await user.type(entry(), " Cam");
  await user.tab();
  await waitFor(() => expect(current).toEqual({ module: "Accounts", id, name: "Kuzey Cam" }));
});

test("offers quick create below empty results and selects the new account by keyboard", async () => {
  const user = userEvent.setup();
  render(
    <ApiProvider
      orgSlug="lookup"
      service={createClientRecordService(service, { listUsers: async () => [] })}
    >
      <Harness />
    </ApiProvider>,
  );
  await user.click(entry());
  const action = await screen.findByRole("option", { name: "New Account" });
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(11));
  expect(screen.getAllByRole("option").at(-1)).toBe(action);
  await user.keyboard("{ArrowUp}");
  expect(entry().getAttribute("aria-activedescendant")).toBe(action.id);
  await user.type(entry(), "Yeni Cam");
  expect(await screen.findByText("No records found.")).toBeTruthy();
  const [only, ...others] = screen.getAllByRole("option");
  expect(only?.textContent).toBe("New Account");
  expect(others).toEqual([]);
  await user.keyboard("{ArrowDown}{Enter}");
  const dialog = await screen.findByRole("dialog", { name: "Create Account" });
  expect(
    within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Account Name" }).value,
  ).toBe("Yeni Cam");
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(current).toMatchObject({ module: "Accounts", name: "Yeni Cam" });
});

test("offers quick create together with the answer, never while suggestions are pending", async () => {
  const user = userEvent.setup();
  let finish = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const list = service.list.bind(service);
  vi.spyOn(service, "list").mockImplementation(async (module, query) => {
    if (query.search === "Marmara") await pending;
    return list(module, query);
  });
  render(
    <ApiProvider
      orgSlug="lookup"
      service={createClientRecordService(service, { listUsers: async () => [] })}
    >
      <Harness />
    </ApiProvider>,
  );
  await user.type(entry(), "Marmara");
  expect(await screen.findByText("Loading…")).toBeTruthy();
  expect(screen.queryByRole("option")).toBeNull();
  await user.keyboard("{ArrowDown}{Enter}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(entry().value).toBe("Marmara");

  finish();
  await screen.findByRole("option", { name: "Marmara Cam" });
  const action = screen.getByRole("option", { name: "New Account" });
  await user.keyboard("{ArrowUp}");
  expect(entry().getAttribute("aria-activedescendant")).toBe(action.id);
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("dialog", { name: "Create Account" })).toBeTruthy();
});

test("omits quick create when the user may only view accounts", async () => {
  const user = userEvent.setup();
  const permissions = {
    modules: { Accounts: { view: true, create: false } },
  } as unknown as ClientPermissions;
  render(
    <ApiProvider
      orgSlug="lookup"
      service={createClientRecordService(service, { listUsers: async () => [] })}
    >
      <PermissionsProvider permissions={permissions}>
        <Harness />
      </PermissionsProvider>
    </ApiProvider>,
  );
  await user.type(entry(), "Marmara");
  expect(await screen.findByRole("option", { name: "Marmara Cam" })).toBeTruthy();
  expect(screen.queryByRole("option", { name: "New Account" })).toBeNull();
  await user.clear(entry());
  await user.type(entry(), "Unlisted");
  expect(await screen.findByText("No records found.")).toBeTruthy();
  expect(screen.queryByRole("option", { name: "New Account" })).toBeNull();
});

test("shows Yeni Firma in Turkish", async () => {
  const user = userEvent.setup();
  render(
    <LanguageProvider language="tr">
      <ApiProvider
        orgSlug="lookup"
        service={createClientRecordService(service, { listUsers: async () => [] })}
      >
        <Harness />
      </ApiProvider>
    </LanguageProvider>,
  );
  await user.click(entry());
  expect(await screen.findByRole("option", { name: "Yeni Firma" })).toBeTruthy();
});

test("selects the only match with the mouse", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.type(entry(), "marmara");
  await user.click(await screen.findByRole("option", { name: "Marmara Cam" }));
  expect(current).toEqual({ module: "Accounts", id: ids["Marmara Cam"], name: "Marmara Cam" });
  expect(entry().value).toBe("Marmara Cam");
  expect(screen.queryByRole("option")).toBeNull();
});

test("selects one of many with the keyboard", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.type(entry(), "zirve");
  const options = await screen.findAllByRole("option");
  expect(options).toHaveLength(2);
  const second = options[1]?.textContent ?? "";
  await user.keyboard("{ArrowDown}{Enter}");
  expect(current).toMatchObject({ id: ids[second], name: second });
});

test("keyboard navigation reveals a lookup result inside the list", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.type(entry(), "zirve");
  const list = await screen.findByRole("listbox");
  const [, second] = within(list).getAllByRole("option");
  if (!second) throw new Error("Expected a second lookup result");
  const rows = second.parentElement;
  if (!rows) throw new Error("Expected the scrolling rows");
  vi.spyOn(rows, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 32));
  vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 32, 300, 32));
  await user.keyboard("{ArrowDown}");
  expect(rows.scrollTop).toBe(32);
  expect(document.documentElement.scrollTop).toBe(0);
  expect(entry().getAttribute("aria-activedescendant")).toBe(second.id);
});

test("takes a fully typed name when the field is left", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.type(entry(), "marmara cam");
  await screen.findByRole("option", { name: "Marmara Cam" });
  await user.click(screen.getByRole("button", { name: "Elsewhere" }));
  await waitFor(() => expect(current).toMatchObject({ id: ids["Marmara Cam"] }));
});

test("keeps unmatched text, says so and fails form validation", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.type(entry(), "Nobody Ltd");
  expect(await screen.findByText("No records found.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Elsewhere" }));
  expect(await screen.findByText(/No matching record for "Nobody Ltd"/)).toBeTruthy();
  expect(entry().value).toBe("Nobody Ltd");
  expect(validateRecordForm([field], { Account_Name: current }, (f) => f.label)).toEqual({
    Account_Name: "Choose an existing record for Account Name.",
  });
});

test("makes a new record from the picker and selects it, keeping the outer form", async () => {
  const user = userEvent.setup();
  const outerSubmit = vi.fn((event: FormEvent) => event.preventDefault());
  render(
    <ApiProvider
      orgSlug="lookup"
      service={createClientRecordService(service, { listUsers: async () => [] })}
    >
      <form onSubmit={outerSubmit}>
        <input aria-label="Other field" defaultValue="" />
        <Harness />
      </form>
    </ApiProvider>,
  );
  await user.type(screen.getByRole("textbox", { name: "Other field" }), "unsaved");
  await user.type(entry(), "Brand New");
  await user.click(screen.getByRole("button", { name: "Open Account Name lookup" }));
  await user.click(await screen.findByRole("button", { name: "New Account" }));
  const dialog = await screen.findByRole("dialog", { name: "Create Account" });
  const name = within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Account Name" });
  expect(name.value).toBe("Brand New");
  await user.clear(name);
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(within(dialog).getByText(/Account Name.*(empty|required)/)).toBeTruthy();
  await user.type(name, "Brand New{Enter}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(current).toMatchObject({ module: "Accounts", name: "Brand New" });
  const id = (current as { id: string }).id;
  expect((await service.get("Accounts", id)).fields.Account_Name).toBe("Brand New");
  expect(outerSubmit).not.toHaveBeenCalled();
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Other field" }).value).toBe(
    "unsaved",
  );
});

test("does not guess between two records with the same name", async () => {
  await service.create("Accounts", { Account_Name: "Marmara Cam" });
  const user = userEvent.setup();
  render(<Harness />);
  await user.type(entry(), "Marmara Cam");
  expect(await screen.findAllByRole("option")).toHaveLength(2);
  await user.click(screen.getByRole("button", { name: "Elsewhere" }));
  expect(await screen.findByText(/No matching record/)).toBeTruthy();
  expect(current).toBe("Marmara Cam");
});

test("suggests records typed without accents but never picks one by itself", async () => {
  const user = userEvent.setup();
  const { id } = await service.create("Accounts", { Account_Name: "Şahinöz Çelik" });
  render(<Harness />);
  await user.type(entry(), "sahinoz celik");
  await screen.findByRole("option", { name: "Şahinöz Çelik" });
  await user.click(screen.getByRole("button", { name: "Elsewhere" }));
  // "Sahinoz" and "Şahinöz" are different names; only a choice links the record.
  expect(current).toBe("sahinoz celik");
  await user.click(entry());
  await user.keyboard("{End} ");
  await user.click(await screen.findByRole("option", { name: "Şahinöz Çelik" }));
  expect(current).toEqual({ module: "Accounts", id, name: "Şahinöz Çelik" });
});
