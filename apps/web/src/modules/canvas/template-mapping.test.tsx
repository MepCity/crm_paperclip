import type { TemplateView } from "@crm/core/canvas";
import { build, field } from "@crm/core/canvas/build";
import { templateFieldMapping } from "@crm/core/canvas/template";
import type { FieldDefinition } from "@crm/core/records";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import type { ModuleFacts } from "./module-facts";
import { MappedTemplate } from "./template-mapping";

vi.mock("./actions", () => ({}));
afterEach(cleanup);

const sample: FieldDefinition = {
  apiName: "Origin",
  label: "Origin",
  dataType: "text",
  required: false,
  unique: false,
  readOnly: false,
  massUpdate: false,
  views: { view: true, create: true, edit: true, quickCreate: true },
};
const destination = { ...sample, apiName: "Destination", label: "Destination" };
const wrong = { ...sample, apiName: "Wrong", label: "Wrong", dataType: "boolean" as const };
const facts: ModuleFacts = {
  module: "Leads",
  fields: [sample],
  standard: [],
  sections: [],
  nameField: "",
  cardFields: [],
  lists: [],
  actions: [],
  blocks: [],
};
const definition = build({ gap: 8, maxWidth: null }, [
  field(sample.apiName, { style: { color: "#000000" } }),
]);
const view: TemplateView = {
  id: "view",
  layoutId: "layout",
  module: "Contacts",
  publishedName: null,
  saved: false,
  fields: [destination, wrong],
  sourceFields: [sample],
  draft: {
    fields: templateFieldMapping(definition, [sample], [destination, wrong], {}),
    styles: {},
    hidden: [],
  },
};

it("opens a field's mapping from the keyboard and offers only compatible destinations", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn();
  render(
    <MappedTemplate
      view={view}
      definition={definition}
      facts={facts}
      busy={false}
      onDirty={() => {}}
      onSave={onSave}
    />,
  );
  const fieldButton = screen.getByRole("button", { name: "Map field Origin" });
  fieldButton.focus();
  await user.keyboard("{Shift>}{F10}{/Shift}");
  const dialog = within(await screen.findByRole("dialog", { name: "Map field Origin" }));
  const choices = dialog.getByRole("combobox", { name: "Mapped field" });
  expect(within(choices).queryByRole("option", { name: "Wrong" })).toBeNull();
  expect(within(choices).getByRole("option", { name: "N/A" })).toBeTruthy();
  await user.selectOptions(choices, destination.apiName);
  const field = fieldButton.closest("[data-part]");
  if (!field) throw new Error("Missing mapped field.");
  fireEvent.contextMenu(field);
  expect(await screen.findByRole("dialog", { name: "Map field Origin" })).toBeTruthy();
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Save Contacts" }));
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({
      fields: { p1: expect.objectContaining({ target: destination.apiName }) },
    }),
  );
});

it("highlights overrides without storing the display preference and restores the selected style", async () => {
  const user = userEvent.setup();
  const onSave = vi.fn();
  const onDirty = vi.fn();
  const { container } = render(
    <MappedTemplate
      view={view}
      definition={definition}
      facts={facts}
      busy={false}
      onDirty={onDirty}
      onSave={onSave}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Edit Style" }));
  await user.click(screen.getByRole("button", { name: "Italic" }));
  expect(container.querySelector<HTMLElement>('[data-part="p1"]')?.style.fontStyle).toBe("italic");
  const previous = onDirty.mock.calls.length;
  await user.click(screen.getByRole("switch", { name: "Highlight Style Overrides" }));
  expect(container.querySelector('[data-part="p1"]')?.classList.contains("ce-style-override")).toBe(
    true,
  );
  expect(onDirty.mock.calls).toHaveLength(previous);
  await user.click(screen.getByRole("button", { name: "Save Contacts" }));
  expect(onSave).toHaveBeenLastCalledWith(
    expect.objectContaining({
      styles: { p1: { style: { set: { italic: true }, unset: [] } } },
    }),
  );
  await user.click(screen.getByRole("button", { name: "Restore Styles" }));
  expect(container.querySelector('[data-part="p1"]')?.classList.contains("ce-style-override")).toBe(
    false,
  );
  expect(container.querySelector<HTMLElement>('[data-part="p1"]')?.style.fontStyle).toBe("");
  await user.click(screen.getByRole("button", { name: "Save Contacts" }));
  expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ styles: {} }));
});
