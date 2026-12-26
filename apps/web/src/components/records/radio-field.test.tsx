import type { FieldDefinition } from "@crm/core/records";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { FieldValueView } from "./detail/field-value";
import { InlineFieldEditor } from "./detail/inline-field-editor";
import { FieldInput } from "./form/field-input";

afterEach(cleanup);

const field: FieldDefinition = {
  apiName: "Grade",
  label: "Grade",
  dataType: "picklist",
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: true,
  views: { view: true, create: true, edit: true, quickCreate: true },
  picklist: [
    { displayValue: "Altın", storedValue: "gold", color: "yellow" },
    { displayValue: "Gümüş", storedValue: "silver" },
  ],
  radio: { style: "radio", show: "all" },
};
const format = { locale: "tr-TR", timeZone: "Europe/Istanbul", language: "tr" };

it.each(["radio", "group"] as const)("picks and clears a value with %s buttons", async (style) => {
  const changes = vi.fn();
  function Form() {
    const [value, setValue] = useState<string | null>(null);
    return (
      <FieldInput
        field={{ ...field, radio: { style, show: "all" } }}
        value={value}
        onChange={(next) => {
          changes(next);
          setValue(next as string | null);
        }}
      />
    );
  }
  render(<Form />);
  const checked = () =>
    screen
      .getAllByRole<HTMLInputElement>("radio")
      .filter((radio) => radio.checked)
      .map((radio) => radio.value);
  expect(screen.getAllByRole("radio")).toHaveLength(3);
  expect(checked()).toEqual([""]);
  await userEvent.click(screen.getByRole("radio", { name: "Gümüş" }));
  expect(checked()).toEqual(["silver"]);
  await userEvent.click(screen.getByRole("radio", { name: "-None-" }));
  expect(changes.mock.calls).toEqual([["silver"], [null]]);
});

it("saves the choice made in place", async () => {
  const save = vi.fn(async () => {});
  render(
    <InlineFieldEditor
      field={field}
      value="gold"
      onSave={save}
      onCancel={vi.fn()}
      onComplete={vi.fn()}
    />,
  );
  await userEvent.click(screen.getByRole("radio", { name: "Gümüş" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(save).toHaveBeenCalledWith({ Grade: "silver" }, { Grade: "gold" });
});

it("shows every option with the chosen one marked, or the chosen one alone", () => {
  const { container, unmount } = render(
    <FieldValueView field={field} value="silver" format={format} />,
  );
  expect(container.textContent).toContain("Altın");
  expect(container.querySelector("[data-radio-chosen]")?.textContent).toContain("Gümüş");
  unmount();
  const selected = { ...field, radio: { style: "radio", show: "selected" } } as FieldDefinition;
  const alone = render(<FieldValueView field={selected} value="silver" format={format} />);
  expect(alone.container.textContent).toBe("Gümüş");
});
