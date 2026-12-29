import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import type { UnmappedColumn } from "./create-fields-dialog";
import { type FieldMapping, ImportMappingStep, type ImportMappingStepProps } from "./mapping-step";

const fields = [
  { apiName: "Last_Name", label: "Last Name", required: true },
  { apiName: "Email", label: "Email", required: false },
  { apiName: "Company", label: "Company", required: true },
];
const base: ImportMappingStepProps = {
  headers: [" last NAME ", "EMAIL", "Unknown", "Last_Name"],
  sampleRows: [["", "example@example.test"], ["Example"]],
  fields,
  mapping: [],
  onMappingChange: vi.fn(),
  defaults: [],
  onDefaultsChange: vi.fn(),
  requireAllRequired: true,
  onValidityChange: vi.fn(),
};
function Harness(props: Partial<ImportMappingStepProps>) {
  const [mapping, setMapping] = useState<FieldMapping[]>(props.mapping ?? []);
  const [defaults, setDefaults] = useState(props.defaults ?? []);
  return (
    <ImportMappingStep
      {...base}
      {...props}
      mapping={mapping}
      onMappingChange={setMapping}
      defaults={defaults}
      onDefaultsChange={setDefaults}
    />
  );
}
async function choose(user: ReturnType<typeof userEvent.setup>, label: RegExp, option: string) {
  await user.click(screen.getByRole("button", { name: label }));
  await user.click(screen.getByRole("option", { name: option }));
}
afterEach(cleanup);

test("tabs count and filter columns; samples use the first nonempty value", async () => {
  const user = userEvent.setup();
  render(<Harness mapping={[{ column: 1, field: "Email" }]} />);
  expect(screen.getByRole("tab", { name: "Mapped (1)" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Unmapped (3)" })).toBeTruthy();
  expect(screen.getByText("Example")).toBeTruthy();
  await user.click(screen.getByRole("tab", { name: "Mapped (1)" }));
  expect(screen.getAllByRole("row")).toHaveLength(2);
  expect(screen.queryByText("Example")).toBeNull();
  await user.click(screen.getByRole("tab", { name: "Unmapped (3)" }));
  expect(screen.getAllByRole("row")).toHaveLength(4);
  expect(screen.queryByText("example@example.test")).toBeNull();
  await user.click(screen.getByRole("tab", { name: "All" }));
  expect(screen.getAllByRole("row")).toHaveLength(5);
});

test("auto mapping matches labels and API names ignoring case and whitespace; reset clears all", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  await user.click(screen.getByRole("button", { name: "Auto Mapping" }));
  // Two columns name the same field: only the first is mapped, so the result is valid.
  expect(screen.getByRole("tab", { name: "Mapped (2)" })).toBeTruthy();
  expect(screen.queryByText("This field is already mapped.")).toBeNull();
  expect(screen.getByRole("button", { name: /CRM field for Unknown/ }).textContent).toContain(
    "None",
  );
  await user.click(screen.getByRole("button", { name: "Reset" }));
  expect(screen.getByRole("tab", { name: "Unmapped (4)" })).toBeTruthy();
  expect(screen.queryByText("This field is already mapped.")).toBeNull();
});

test("auto mapping also matches aliases such as Turkish labels, ignoring diacritics", async () => {
  const user = userEvent.setup();
  render(
    <Harness
      headers={["firma ADI", "E-posta", "Bilinmeyen"]}
      fields={[
        { apiName: "Account_Name", label: "Account Name", required: false, aliases: ["Firma Adı"] },
        { apiName: "Email", label: "Email", required: false, aliases: ["E-posta"] },
      ]}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Auto Mapping" }));
  expect(screen.getByRole("tab", { name: "Mapped (2)" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Unmapped (1)" })).toBeTruthy();
});

test("manual mapping toggles replacement inputs and retains typed replacement values", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  const replacement = screen.getByRole("textbox", {
    name: /Replace empty values with for Unknown/,
  }) as HTMLInputElement;
  expect(replacement.disabled).toBe(true);
  await choose(user, /CRM field for Unknown/, "Email");
  expect(replacement.disabled).toBe(false);
  await user.type(replacement, "fallback@example.test");
  expect(replacement.value).toBe("fallback@example.test");
  await choose(user, /CRM field for Unknown/, "None");
  expect(replacement.disabled).toBe(true);
});

test("required warning is conditional and nonempty defaults satisfy required fields", () => {
  const { rerender } = render(<ImportMappingStep {...base} />);
  expect(screen.getByRole("alert").textContent).toBe("Map the required fields: Last Name, Company");
  rerender(<ImportMappingStep {...base} defaults={[{ field: "Company", value: "Example" }]} />);
  expect(screen.getByRole("alert").textContent).toBe("Map the required fields: Last Name");
  rerender(<ImportMappingStep {...base} requireAllRequired={false} />);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("default rows add, edit and remove; mapped fields are excluded", async () => {
  const user = userEvent.setup();
  render(<Harness mapping={[{ column: 1, field: "Email" }]} />);
  await user.click(screen.getByRole("button", { name: "+ Add default value" }));
  await user.click(screen.getByRole("button", { name: /Default field 1/ }));
  const list = screen.getByRole("listbox");
  expect(within(list).queryByRole("option", { name: "Email" })).toBeNull();
  await user.click(within(list).getByRole("option", { name: "Company *" }));
  await user.type(screen.getByRole("textbox", { name: "Default value 1" }), "Example");
  expect(screen.getByRole("alert").textContent).toBe("Map the required fields: Last Name");
  await user.click(screen.getByRole("button", { name: "Remove default value 1" }));
  expect(screen.queryByRole("textbox", { name: "Default value 1" })).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("Company");
});

test("validity reacts to missing fields, defaults, duplicate mappings and update mode", () => {
  const onValidityChange = vi.fn();
  const { rerender } = render(<ImportMappingStep {...base} onValidityChange={onValidityChange} />);
  expect(onValidityChange).toHaveBeenLastCalledWith(false);
  const mapping = [{ column: 0, field: "Last_Name" }];
  rerender(
    <ImportMappingStep
      {...base}
      mapping={mapping}
      defaults={[{ field: "Company", value: "Example" }]}
      onValidityChange={onValidityChange}
    />,
  );
  expect(onValidityChange).toHaveBeenLastCalledWith(true);
  rerender(
    <ImportMappingStep
      {...base}
      mapping={[...mapping, { column: 2, field: "Last_Name" }]}
      requireAllRequired={false}
      onValidityChange={onValidityChange}
    />,
  );
  expect(onValidityChange).toHaveBeenLastCalledWith(false);
  rerender(
    <ImportMappingStep {...base} requireAllRequired={false} onValidityChange={onValidityChange} />,
  );
  expect(onValidityChange).toHaveBeenLastCalledWith(true);
  rerender(
    <ImportMappingStep
      {...base}
      mapping={mapping}
      defaults={[{ field: "Company", value: "   " }]}
      onValidityChange={onValidityChange}
    />,
  );
  expect(onValidityChange).toHaveBeenLastCalledWith(false);
});

test("Create New Fields is unavailable and marked for M11", () => {
  render(<Harness />);
  const button = screen.getByRole("button", { name: /Create New Fields/ });
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(button.getAttribute("data-later-module")).toBe("M11");
});

test("Create New Fields makes fields for the chosen unmapped columns and maps them", async () => {
  const user = userEvent.setup();
  const onCreateFields = vi.fn(async (columns: UnmappedColumn[]) =>
    columns.map(({ column, header }) => ({ column, apiName: `${header}_New`, label: header })),
  );
  function WithCreated() {
    const [extra, setExtra] = useState<typeof fields>([]);
    return (
      <Harness
        mapping={[
          { column: 0, field: "Last_Name" },
          { column: 1, field: "Email" },
          { column: 2, field: null },
          { column: 3, field: null },
        ]}
        fields={[...fields, ...extra]}
        columns={[{ type: "text" }, { type: "email" }, { type: "date" }, { type: "text" }]}
        onCreateFields={async (columns) => {
          const made = await onCreateFields(columns);
          setExtra(made.map(({ apiName, label }) => ({ apiName, label, required: false })));
          return made;
        }}
      />
    );
  }
  render(<WithCreated />);
  await user.click(screen.getByRole("button", { name: "Create New Fields" }));
  const dialog = await screen.findByTestId("create-import-fields");
  await user.click(within(dialog).getByRole("checkbox", { name: "Create a field for Last_Name" }));
  // The type starts as what the values look like.
  const type = within(dialog).getByRole("button", { name: /Type of the field for Unknown/ });
  expect(type.textContent).toContain("Date");
  await user.click(type);
  await user.click(await screen.findByRole("option", { name: "Currency" }));
  await user.click(within(dialog).getByRole("button", { name: "Create" }));
  expect(onCreateFields).toHaveBeenCalledWith([{ column: 2, header: "Unknown", type: "currency" }]);
  expect(await screen.findByRole("tab", { name: "Mapped (3)" })).toBeTruthy();
});

test("Create New Fields says why it is unavailable without the right to customize", () => {
  render(<Harness />);
  const button = screen.getByRole("button", { name: "Create New Fields" });
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(button.getAttribute("title")).toBe(
    "Only users who may customize modules can create fields.",
  );
});

test("a column takes the format its values need for the field it fills", async () => {
  const user = userEvent.setup();
  const onMappingChange = vi.fn();
  const typed = [
    { apiName: "Closing_Date", label: "Closing Date", required: false, type: "date" },
    { apiName: "Amount", label: "Amount", required: false, type: "currency" },
    { apiName: "Next_Step", label: "Next Step", required: false, type: "text" },
  ];
  const props = {
    ...base,
    headers: ["When"],
    sampleRows: [["12/31/2026"]],
    columns: [{ type: "date" as const, date: "mdy" as const }],
    fields: typed,
    requireAllRequired: false,
    onMappingChange,
  };
  const { rerender } = render(<ImportMappingStep {...props} />);
  expect(screen.queryByRole("button", { name: /Format of When/ })).toBeNull();
  await choose(user, /CRM field for When/, "Closing Date");
  const chosen = [{ column: 0, field: "Closing_Date", format: "mdy" as const }];
  expect(onMappingChange).toHaveBeenLastCalledWith(chosen);
  rerender(<ImportMappingStep {...props} mapping={chosen} />);
  expect(screen.getByRole("button", { name: /Format of When/ }).textContent).toContain(
    "Month, day, year",
  );
  // A format for dates says nothing about a number or a text.
  await choose(user, /CRM field for When/, "Amount");
  expect(onMappingChange).toHaveBeenLastCalledWith([{ column: 0, field: "Amount" }]);
});

test("the sample of a number follows the field that is chosen by hand", async () => {
  const user = userEvent.setup();
  render(
    <Harness
      headers={["Size"]}
      sampleRows={[["4,5"]]}
      sampleTexts={[["4.5"]]}
      requireAllRequired={false}
      fields={[
        { apiName: "Amount", label: "Amount", required: false, type: "currency" },
        { apiName: "Description", label: "Description", required: false, type: "textarea" },
      ]}
    />,
  );
  expect(screen.getByText("4,5")).toBeTruthy();
  await choose(user, /CRM field for Size/, "Description");
  expect(screen.getByText("4.5")).toBeTruthy();
  await choose(user, /CRM field for Size/, "Amount");
  expect(screen.getByText("4,5")).toBeTruthy();
});

test("values of a list are chosen, not typed", async () => {
  const user = userEvent.setup();
  render(
    <Harness
      fields={[
        ...fields,
        {
          apiName: "Lead_Source",
          label: "Lead Source",
          required: false,
          type: "picklist",
          options: [
            { value: "-None-", label: "-None-" },
            { value: "Web", label: "Web sitesi" },
          ],
        },
      ]}
      defaults={[{ field: "Lead_Source", value: "" }]}
    />,
  );
  await user.click(screen.getByRole("button", { name: /Default value 1/ }));
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
    "None",
    "Web sitesi",
  ]);
  await user.click(screen.getByRole("option", { name: "Web sitesi" }));
  expect(screen.getByRole("button", { name: /Default value 1/ }).textContent).toContain(
    "Web sitesi",
  );
});

test("the field existing records are found by needs a column", () => {
  const onValidityChange = vi.fn();
  const props = { ...base, requireAllRequired: false, matchField: "Email", onValidityChange };
  const { rerender } = render(<ImportMappingStep {...props} />);
  expect(screen.getByRole("alert").textContent).toContain('Existing records are found by "Email"');
  expect(onValidityChange).toHaveBeenLastCalledWith(false);
  rerender(<ImportMappingStep {...props} mapping={[{ column: 1, field: "Email" }]} />);
  expect(onValidityChange).toHaveBeenLastCalledWith(true);
});
