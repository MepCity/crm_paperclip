import { randomUUID } from "node:crypto";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type FormEvent, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { FieldInput } from "./field-input";
import { validateRecordForm } from "./form-validation";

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
afterEach(cleanup);

const entry = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Account Name" });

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
  vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 32));
  vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 32, 300, 32));
  await user.keyboard("{ArrowDown}");
  expect(list.scrollTop).toBe(32);
  expect(document.documentElement.scrollTop).toBe(0);
  expect(entry().getAttribute("aria-activedescendant")).toBe(second.id);
});

test("takes a fully typed name when the field is left", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.type(entry(), "marmara cam");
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
