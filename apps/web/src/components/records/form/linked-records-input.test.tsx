import type { FieldDefinition, FieldValue, ModuleMetadata } from "@crm/core/records";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { ApiProvider, type ClientRecordService } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { FieldInput } from "./field-input";

afterEach(cleanup);

const accounts = {
  ...{ apiName: "Accounts", singularLabel: "Account", pluralLabel: "Accounts" },
  ...{ businessCardFields: [], layout: [] },
  fields: [
    {
      ...{ apiName: "Account_Name", label: "Account Name", dataType: "text" },
      views: { view: true, create: true, edit: true, quickCreate: false },
    },
  ],
} as unknown as ModuleMetadata;
const rows = ["Alpha", "Beta", "Gamma"].map((name, index) => ({
  id: `a-${index}`,
  fields: { Account_Name: name },
}));
const view = { id: "v", name: "All", isDefault: true, columns: ["Account_Name"] };
const service = {
  getModule: async () => accounts,
  listViews: async () => [view],
  getView: async () => view,
  list: async () => ({ records: rows, moreRecords: false, page: 1, perPage: 10 }),
  count: async () => rows.length,
} as unknown as ClientRecordService;
const field: FieldDefinition = {
  ...{ apiName: "Partners", label: "Partners", dataType: "multiselectlookup", custom: true },
  ...{ required: false, readOnly: false, massUpdate: false, unique: false },
  ...{ acceptsJsonArray: true, lookup: { module: "Accounts" }, relatedLabel: "Partner of" },
  views: { view: true, create: true, edit: true, quickCreate: false },
};
const ref = (id: string, name: string) => ({ module: "Accounts", id, name });

test("adds records that are not linked yet and takes single ones out", async () => {
  const user = userEvent.setup();
  const changed = vi.fn();
  function Form() {
    const [value, setValue] = useState<FieldValue>([
      ref("a-0", "Alpha"),
      ref("restricted:1", "No access"),
    ]);
    return (
      <FieldInput
        field={field}
        value={value}
        onChange={(next) => {
          changed(next);
          setValue(next);
        }}
      />
    );
  }
  render(
    <ApiProvider orgSlug="org" service={service}>
      <Form />
    </ApiProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Add Partners" }));
  const dialog = await screen.findByRole("dialog");
  const choice = (name: string) => within(dialog).findByRole("checkbox", { name });
  await choice("Beta");
  expect(within(dialog).queryByText("Alpha")).toBeNull();
  await user.click(await choice("Beta"));
  await user.click(await choice("Gamma"));
  await user.click(within(dialog).getByRole("button", { name: "Add" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(changed).toHaveBeenLastCalledWith([
    ref("a-0", "Alpha"),
    ref("restricted:1", "No access"),
    ref("a-1", "Beta"),
    ref("a-2", "Gamma"),
  ]);
  await user.click(screen.getByRole("button", { name: "Remove Alpha" }));
  for (const name of ["No access", "Beta", "Gamma"])
    await user.click(screen.getByRole("button", { name: `Remove ${name}` }));
  expect(changed).toHaveBeenLastCalledWith(null);
});
