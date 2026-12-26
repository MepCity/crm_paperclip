// @vitest-environment jsdom
import type {
  CustomizationField,
  LayoutDefinition,
  LayoutSaveCommand,
} from "@crm/core/customization";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LayoutEditor } from "./layout-editor";
import { LayoutsScreen } from "./layouts-screen";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => {
  refresh.mockClear();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "");
});

const fieldMenu = (name: string) => screen.getByRole("button", { name: `Actions for ${name}` });
const sectionMenu = (name: string) => screen.getByRole("button", { name: `Settings for ${name}` });
const labelInput = () => screen.getByRole("textbox", { name: "Field label" });
const saveButton = () => screen.getByRole("button", { name: "Save" });
const box = (id: string) => document.querySelector(`[data-field-id="${id}"]`);
const column = (section: string, index: number) =>
  document.querySelector(`[data-section="${section}"] [data-column="${index}"]`) as HTMLElement;
const tile = (kind: string) => document.querySelector(`[data-field-kind="${kind}"]`) as HTMLElement;
const sectionName = (name: string) => screen.getByLabelText(`Section Name ${name}`);

const mockFields: CustomizationField[] = [
  {
    id: "field:First_Name",
    apiName: "First_Name",
    label: "First Name",
    dataType: "text",
    required: false,
    readOnly: false,
    unique: false,
    massUpdate: true,
    views: { view: true, create: true, edit: true, quickCreate: true },
    lifecycle: "active",
  },
  {
    id: "field:Last_Name",
    apiName: "Last_Name",
    label: "Last Name",
    dataType: "text",
    required: true,
    readOnly: false,
    unique: false,
    massUpdate: true,
    views: { view: true, create: true, edit: true, quickCreate: true },
    lifecycle: "active",
  },
  {
    id: "field:Company",
    apiName: "Company",
    label: "Company",
    dataType: "text",
    required: true,
    readOnly: false,
    unique: false,
    massUpdate: true,
    views: { view: true, create: true, edit: true, quickCreate: true },
    lifecycle: "active",
  },
  {
    id: "field:Email",
    apiName: "Email",
    label: "Email",
    dataType: "email",
    required: false,
    readOnly: false,
    unique: false,
    massUpdate: true,
    views: { view: true, create: true, edit: true, quickCreate: true },
    lifecycle: "active",
  },
  {
    id: "field:Annual_Revenue",
    apiName: "Annual_Revenue",
    label: "Annual Revenue",
    dataType: "currency",
    required: false,
    readOnly: false,
    unique: false,
    massUpdate: true,
    views: { view: true, create: true, edit: true, quickCreate: true },
    lifecycle: "active",
  },
];

const mockLayout: LayoutDefinition = {
  id: "Leads:layout:default",
  label: "Standard",
  isDefault: true,
  sections: [
    {
      id: "sec-info",
      label: "Lead Information",
      columnCount: 2,
      columns: [
        ["field:First_Name", "field:Last_Name"],
        ["field:Company", "field:Email"],
      ],
      fields: ["field:First_Name", "field:Last_Name", "field:Company", "field:Email"],
    },
    {
      id: "sec-other",
      label: "Other Details",
      columnCount: 1,
      columns: [[]],
      fields: [],
    },
  ],
};

describe("LayoutEditor Component", () => {
  it("renders layout editor with sections, columns, and available fields", () => {
    render(
      <LayoutEditor
        orgSlug="acme"
        module="Leads"
        initialLayout={mockLayout}
        fields={mockFields}
        initialRevision="v1:0"
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "Create Lead" })).toBeDefined();
    expect(saveButton()).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Save and Close" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Back to Layouts" })).toBeDefined();

    // Section 1
    expect(sectionName("Lead Information")).toBeDefined();
    expect(screen.getByText("First Name")).toBeDefined();
    expect(screen.getByText("Last Name")).toBeDefined();
    expect(screen.getByText("Company")).toBeDefined();
    expect(fieldMenu("Email")).toBeDefined();

    // Required badges for Last Name and Company
    const requiredBadges = screen.getAllByText("Required");
    expect(requiredBadges.length).toBeGreaterThanOrEqual(2);

    // Section 2
    expect(sectionName("Other Details")).toBeDefined();

    // Available / Unused fields panel has Annual Revenue
    expect(screen.getByText("Unused Items")).toBeDefined();
    expect(screen.getByText("Annual Revenue")).toBeDefined();
    expect(screen.getByRole("button", { name: "Add Annual Revenue to layout" })).toBeDefined();
  });

  it("hides fields and sections of an app that is not installed, and keeps their place", async () => {
    const layout: LayoutDefinition = {
      ...mockLayout,
      sections: mockLayout.sections.map((section) =>
        section.id === "sec-other"
          ? { ...section, columns: [["field:Annual_Revenue"]], fields: ["field:Annual_Revenue"] }
          : section,
      ),
    };
    const fetched = vi.fn(async (..._call: unknown[]) => Response.json({}, { status: 500 }));
    vi.stubGlobal("fetch", fetched);
    render(
      <LayoutEditor
        orgSlug="acme"
        module="Leads"
        initialLayout={layout}
        fields={mockFields}
        closed={["field:Annual_Revenue", "field:Email"]}
        initialRevision="v1:0"
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText("Section Name Other Details")).toBeNull();
    expect(screen.queryByText("Other Details")).toBeNull();
    expect(screen.queryByText("Annual Revenue")).toBeNull();
    expect(screen.queryByRole("button", { name: "Actions for Email" })).toBeNull();
    const name = sectionName("Lead Information");
    await userEvent.clear(name);
    await userEvent.type(name, "People");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetched).toHaveBeenCalled());
    const sent = JSON.stringify(fetched.mock.calls);
    for (const id of ["field:Annual_Revenue", "field:Email"]) expect(sent).toContain(id);
    vi.unstubAllGlobals();
  });

  it("allows reordering fields within a column", async () => {
    render(
      <LayoutEditor
        orgSlug="acme"
        module="Leads"
        initialLayout={mockLayout}
        fields={mockFields}
        initialRevision="v1:0"
        onCancel={vi.fn()}
      />,
    );

    await userEvent.click(fieldMenu("First Name"));
    const moveDownFirst = screen.getByRole("button", { name: "Move First Name down" });
    await userEvent.click(moveDownFirst);

    await userEvent.click(fieldMenu("First Name"));
    // After moving down, First Name move up should now be enabled
    expect(screen.getByRole("button", { name: "Move First Name up" })).not.toHaveProperty(
      "disabled",
      true,
    );
  });

  it("allows moving fields between columns", async () => {
    render(
      <LayoutEditor
        orgSlug="acme"
        module="Leads"
        initialLayout={mockLayout}
        fields={mockFields}
        initialRevision="v1:0"
        onCancel={vi.fn()}
      />,
    );

    await userEvent.click(fieldMenu("First Name"));
    const moveToCol2 = screen.getByRole("button", { name: "Move First Name to column 2" });
    await userEvent.click(moveToCol2);

    await userEvent.click(fieldMenu("First Name"));
    // First Name should now be in Column 2 and have a button to move to column 1
    expect(screen.getByRole("button", { name: "Move First Name to column 1" })).toBeDefined();
  });

  it("allows hiding a field from the layout into available fields", async () => {
    render(
      <LayoutEditor
        orgSlug="acme"
        module="Leads"
        initialLayout={mockLayout}
        fields={mockFields}
        initialRevision="v1:0"
        onCancel={vi.fn()}
      />,
    );

    await userEvent.click(fieldMenu("Email"));
    await userEvent.click(screen.getByRole("button", { name: "Remove Field" }));

    // Email should now be in Available Fields panel
    expect(screen.getByRole("button", { name: "Add Email to layout" })).toBeDefined();
  });

  it("allows placing an available field into the layout", async () => {
    render(
      <LayoutEditor
        orgSlug="acme"
        module="Leads"
        initialLayout={mockLayout}
        fields={mockFields}
        initialRevision="v1:0"
        onCancel={vi.fn()}
      />,
    );

    const addRevenue = screen.getByRole("button", { name: "Add Annual Revenue to layout" });
    await userEvent.click(addRevenue);

    // Annual Revenue should now have layout controls
    expect(fieldMenu("Annual Revenue")).toBeDefined();
  });

  it("moves a field to another section and offers no picture section", async () => {
    const image = {
      id: "sec-image",
      label: "Lead Image",
      columnCount: 1,
      columns: [[]],
      fields: [],
    };
    render(
      <LayoutEditor
        orgSlug="acme"
        module="Leads"
        initialLayout={{ ...mockLayout, sections: [image, ...mockLayout.sections] }}
        fields={mockFields}
        initialRevision="v1:0"
        onCancel={vi.fn()}
      />,
    );
    await userEvent.click(fieldMenu("Email"));
    const choice = screen.getByRole("combobox", { name: "Section of Email" });
    expect([...choice.querySelectorAll("option")].map((o) => o.textContent)).toEqual([
      "Lead Information",
      "Other Details",
    ]);
    await userEvent.selectOptions(choice, "Other Details");
    const moved = fieldMenu("Email");
    expect(moved.closest("[data-section]")?.getAttribute("data-section")).toBe("sec-other");
    // An unused field goes to the first section people can see.
    await userEvent.click(screen.getByRole("button", { name: "Add Annual Revenue to layout" }));
    const added = fieldMenu("Annual Revenue");
    expect(added.closest("[data-section]")?.getAttribute("data-section")).toBe("sec-info");
  });

  it("saves layout, new fields and a required change together, then shows the real field ids", async () => {
    const fetchMock = vi.fn(async (_path: string, init: RequestInit) => {
      const { command } = JSON.parse(String(init.body)) as { command: LayoutSaveCommand };
      const item = command.create[0];
      if (!item) throw new Error("Missing draft field");
      const id = "stored-region";
      const layout = {
        ...command.layout,
        sections: command.layout.sections.map((section) => ({
          ...section,
          fields: section.fields.map((value) => (value === item.tempId ? id : value)),
          columns: section.columns.map((column) =>
            column.map((value) => (value === item.tempId ? id : value)),
          ),
        })),
      };
      return Response.json({
        revision: "v1:1",
        savedLayout: {
          layout,
          fields: [...mockFields, { ...item.field, lifecycle: "active", id }],
          created: { [item.tempId]: id },
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const onSaved = vi.fn();
    render(
      <LayoutEditor
        orgSlug="acme"
        module="Leads"
        fields={mockFields}
        initialLayout={mockLayout}
        initialRevision="v1:0"
        onCancel={vi.fn()}
        onSaved={onSaved}
      />,
    );

    await userEvent.click(fieldMenu("Email"));
    await userEvent.click(screen.getByRole("button", { name: "Remove Field" }));
    tile("text").focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(labelInput()));
    await userEvent.type(labelInput(), "Region");
    await userEvent.click(fieldMenu("First Name"));
    await userEvent.click(screen.getByRole("button", { name: "Mark as required" }));
    expect(within(box("field:First_Name") as HTMLElement).getByText("Required")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    await userEvent.click(saveButton());
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("Layout saved successfully."),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] ?? [];
    const { command } = JSON.parse(String(init?.body));
    const id = command.create[0].tempId;
    expect(command).toMatchObject({
      type: "layout.save",
      create: [{ field: { apiName: "Region", label: "Region" } }],
      patch: [{ fieldId: "field:First_Name", properties: { required: true } }],
      retire: [],
      layout: {
        sections: [
          { fields: ["field:First_Name", "field:Last_Name", "field:Company", id] },
          { fields: [] },
        ],
      },
    });
    expect(box("stored-region")).toBeTruthy();
    expect(saveButton()).toHaveProperty("disabled", true);
    expect(onSaved).toHaveBeenCalledWith(expect.any(Object), "v1:1", expect.any(Array), []);
  });

  it("allows renaming a section and changing column count", async () => {
    render(
      <LayoutEditor
        orgSlug="acme"
        module="Leads"
        initialLayout={mockLayout}
        fields={mockFields}
        initialRevision="v1:0"
        onCancel={vi.fn()}
      />,
    );

    const secInput = sectionName("Lead Information");
    await userEvent.clear(secInput);
    await userEvent.type(secInput, "Primary Lead Info");
    expect(sectionName("Primary Lead Info")).toBeDefined();

    await userEvent.click(sectionMenu("Primary Lead Info"));
    // Change column count to 1
    const oneColBtn = screen.getByRole("button", { name: "Set Primary Lead Info to 1 column" });
    await userEvent.click(oneColBtn);
    await userEvent.click(sectionMenu("Primary Lead Info"));
    expect(
      screen
        .getByRole("button", { name: "Set Primary Lead Info to 1 column" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("allows adding and removing sections", async () => {
    render(
      <LayoutEditor
        orgSlug="acme"
        module="Leads"
        initialLayout={mockLayout}
        fields={mockFields}
        initialRevision="v1:0"
        onCancel={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "New Section" }));
    const nameInput = sectionName("New Section");
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, "Custom Info");
    expect(sectionName("Custom Info")).toBeDefined();

    await userEvent.click(sectionMenu("Other Details"));
    await userEvent.click(screen.getByRole("button", { name: "Delete section Other Details" }));
    expect(screen.queryByLabelText("Section Name Other Details")).toBeNull();
  });

  it("displays server rejection error when required field is unreachable and preserves draft", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        code: "INVALID_DATA",
        message: "Check the highlighted fields.",
        details: {
          fields: { "field:Company": ["A required field has to be in a section of the layout."] },
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LayoutEditor
        orgSlug="acme"
        module="Leads"
        initialLayout={mockLayout}
        fields={mockFields}
        initialRevision="v1:0"
        onCancel={vi.fn()}
      />,
    );

    // Hide required field Company
    await userEvent.click(fieldMenu("Company"));
    await userEvent.click(screen.getByRole("button", { name: "Remove Field" }));

    // Click Save Layout
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        screen.getByText("A required field has to be in a section of the layout."),
      ).toBeTruthy();
    });

    // Verify draft was preserved: Company is still in Available Fields, not lost
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Add Company to layout" }),
      ),
    );
  });

  it("handles revision conflict (409) and preserves user draft", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ code: "SCHEMA_REVISION_MISMATCH" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LayoutEditor
        orgSlug="acme"
        module="Leads"
        initialLayout={mockLayout}
        fields={mockFields}
        initialRevision="v1:0"
        onCancel={vi.fn()}
      />,
    );

    // Rename section
    const secInput = sectionName("Lead Information");
    await userEvent.clear(secInput);
    await userEvent.type(secInput, "My Draft Name");

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "The layout changed since this page loaded",
      );
    });

    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(refresh).toHaveBeenCalled();

    // Verify user draft was preserved
    expect(sectionName("My Draft Name")).toBeDefined();
  });
});

describe("LayoutsScreen with Editor Integration", () => {
  it("renders Customize Layout button and clickable row when editor is available", async () => {
    render(
      <LayoutsScreen
        orgSlug="acme"
        module="Leads"
        editor={{
          revision: "v1:0",
          layout: mockLayout,
          fields: mockFields,
          retired: [],
        }}
      />,
    );

    expect(screen.getByRole("button", { name: "Customize Layout" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Edit Standard layout" })).toBeDefined();

    // Clicking Customize Layout opens the LayoutEditor
    await userEvent.click(screen.getByRole("button", { name: "Customize Layout" }));
    expect(screen.getByRole("heading", { name: "Create Lead" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Back to Layouts" })).toBeDefined();

    // Clicking Back to Layouts returns to table
    await userEvent.click(screen.getByRole("button", { name: "Back to Layouts" }));
    expect(screen.getByRole("button", { name: "Customize Layout" })).toBeDefined();
  });
});

const canvas = () => document.querySelector<HTMLElement>("[data-layout-canvas]") as HTMLElement;

function canvasGeometry(height = 680) {
  return vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const surface = canvas();
    if (this === surface) return new DOMRect(300, 40, 700, height);
    const sections = [...surface.querySelectorAll("[data-section]")];
    const sectionIndex = sections.indexOf(this.closest("[data-section]") as HTMLElement);
    const top = 100 + sectionIndex * 200 - surface.scrollTop;
    if (this.hasAttribute("data-section")) return new DOMRect(320, top, 660, 176);
    const gapIndex = [...surface.querySelectorAll("[data-section-drop]")].indexOf(this);
    if (gapIndex >= 0) return new DOMRect(320, 84 + gapIndex * 200 - surface.scrollTop, 660, 16);
    const col = this.closest<HTMLElement>("[data-column]");
    if (col) {
      const left = col.dataset.column === "0" ? 330 : 660;
      const width = col.parentElement?.children.length === 1 ? 640 : 310;
      const fields = [...col.querySelectorAll("[data-field-id]")];
      if (this.hasAttribute("data-field-id"))
        return new DOMRect(left, top + 32 + fields.indexOf(this) * 34, width, 34);
      if (this.hasAttribute("data-column-end"))
        return new DOMRect(left, top + 32 + fields.length * 34, width, 24);
      return new DOMRect(left, top + 26, width, 150);
    }
    return new DOMRect(0, 0, 280, height);
  });
}

const transfer = () => ({ setData: vi.fn(), effectAllowed: "", dropEffect: "" });

function dragAt(
  type: "dragover" | "drop",
  target: Element,
  dataTransfer: ReturnType<typeof transfer>,
  x: number,
  y: number,
) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  fireEvent(target, event);
  return event;
}

function drop(source: Element, target: Element, point?: { x: number; y: number }) {
  const geometry = canvasGeometry();
  try {
    const dataTransfer = transfer();
    const rect = target.getBoundingClientRect();
    const x = point?.x ?? rect.left + rect.width / 2;
    const y = point?.y ?? rect.top + (target.hasAttribute("data-field-id") ? 4 : rect.height / 2);
    fireEvent.dragStart(source, { dataTransfer });
    expect(dragAt("dragover", target, dataTransfer, x, y).defaultPrevented).toBe(true);
    expect(document.querySelector("[data-drop-active]")).toBeTruthy();
    expect(dragAt("drop", target, dataTransfer, x, y).defaultPrevented).toBe(true);
    fireEvent.dragEnd(source, { dataTransfer });
  } finally {
    geometry.mockRestore();
  }
}

function mount(extra: Partial<React.ComponentProps<typeof LayoutEditor>> = {}) {
  return render(
    <LayoutEditor
      orgSlug="acme"
      module="Leads"
      fields={mockFields}
      initialLayout={mockLayout}
      initialRevision="v1:0"
      onCancel={vi.fn()}
      {...extra}
    />,
  );
}

it("edits the always-on stage history from the stage field menu", async () => {
  const stage = {
    ...mockFields[0],
    id: "field:Stage",
    label: "Stage",
    apiName: "Stage",
    dataType: "picklist",
    picklist: [{ storedValue: "Qualification", displayValue: "Qualification" }],
  } as CustomizationField;
  const [section] = mockLayout.sections;
  if (!section) throw new Error("Missing section");
  const initialLayout = {
    ...mockLayout,
    sections: [
      { ...section, fields: [stage.id, "field:Company"], columns: [[stage.id], ["field:Company"]] },
    ],
  };
  const fetched = vi.fn(async (_path: string, _init?: RequestInit) =>
    Response.json({}, { status: 500 }),
  );
  vi.stubGlobal("fetch", fetched);
  mount({ module: "Deals", initialLayout, fields: [stage, ...mockFields.slice(2)] });
  await userEvent.click(fieldMenu("Stage"));
  await userEvent.click(screen.getByRole("button", { name: "Edit History Tracking" }));
  const dialog = screen.getByRole("dialog", { name: "Edit History Tracking" });
  const name = within(dialog).getByRole("textbox", { name: "Related list name" });
  expect(name).toHaveProperty("value", "Stage History");
  expect(
    within(dialog).queryByRole("checkbox", { name: "Enable history tracking for picklist values" }),
  ).toBeNull();
  await userEvent.clear(name);
  await userEvent.type(name, "Decision history");
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Company" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(fetched).not.toHaveBeenCalled();
  await userEvent.click(saveButton());
  expect(JSON.parse(String(fetched.mock.calls[0]?.[1]?.body)).command).toMatchObject({
    patch: [
      {
        fieldId: stage.id,
        properties: {
          historyTracking: {
            enabled: true,
            label: "Decision history",
            fields: ["field:Company"],
          },
        },
      },
    ],
  });
});

it("drops a field before another, drags it across columns, and can move it with the keyboard", async () => {
  mount();
  const first = box("field:First_Name");
  if (!first) throw new Error("Missing target");
  drop(tile("text"), first);
  await waitFor(() => expect(document.activeElement).toBe(labelInput()));
  await userEvent.type(labelInput(), "Region");
  const card = labelInput().closest("[data-field-id]");
  expect(column("sec-info", 0).querySelector("[data-field-id]")).toBe(card);
  if (!card) throw new Error("Missing dragged field");
  drop(card, column("sec-other", 0));
  expect(column("sec-other", 0).querySelector("[data-field-id]")).toBe(
    labelInput().closest("[data-field-id]"),
  );
  const handle = screen.getByRole("button", { name: "Move Email" });
  handle.focus();
  await userEvent.keyboard("{Alt>}{ArrowLeft}{/Alt}");
  expect(column("sec-info", 0).querySelector('[data-field-id="field:Email"]')).toBeTruthy();
});

it("drags a section into position and reorders it by its handle", async () => {
  mount();
  const gap = document.querySelector('[data-section-drop="1"]');
  if (!gap) throw new Error("Missing section target");
  drop(screen.getByRole("button", { name: "New Section" }), gap);
  await waitFor(() => expect(document.activeElement).toBe(sectionName("New Section")));
  const name = sectionName("New Section");
  await userEvent.clear(name);
  await userEvent.type(name, "Extra");
  const top = document.querySelector('[data-section-drop="0"]');
  if (!top) throw new Error("Missing section target");
  drop(screen.getByRole("button", { name: "Move section Extra" }), top);
  expect(document.querySelector("[data-section]")).toBe(
    sectionName("Extra").closest("[data-section]"),
  );
});

it("opens properties for a configured type and removes its draft box on dialog cancel", async () => {
  mount();
  drop(tile("picklist"), column("sec-other", 0));
  const dialog = screen.getByRole("dialog", { name: "New Custom Field" });
  expect(within(dialog).getByText(/Pick List/)).toBeTruthy();
  await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("textbox", { name: "Field label" })).toBeNull();
  expect(saveButton()).toHaveProperty("disabled", true);
});

it("validates empty inline labels and focuses the first failing field", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  mount();
  await userEvent.click(tile("text"));
  await userEvent.click(saveButton());
  const input = labelInput();
  expect(input).toHaveProperty("value", "");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  await waitFor(() => expect(document.activeElement).toBe(input));
  expect(fetchMock).not.toHaveBeenCalled();
});

it("stages custom retirement with confirmation and restores an unused retired field in the same save", async () => {
  const field = {
    ...mockFields[0],
    id: "stored-note",
    apiName: "Note",
    label: "Note",
  } as CustomizationField;
  const retired = {
    ...field,
    id: "retired-code",
    apiName: "Code",
    label: "Code",
    lifecycle: "retired",
  } as const;
  const layout = structuredClone(mockLayout);
  const second = layout.sections[1];
  if (!second) throw new Error("Missing section");
  Object.assign(second, { fields: [field.id], columns: [[field.id]] });
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method ? Response.json({}, { status: 500 }) : Response.json({ uses: [] }),
  );
  vi.stubGlobal("fetch", fetchMock);
  mount({ fields: [...mockFields, field], initialLayout: layout, retired: [retired] });
  await userEvent.click(fieldMenu("Note"));
  await userEvent.click(screen.getByRole("button", { name: "Remove Field" }));
  const confirm = await screen.findByRole("button", { name: "Delete Field" });
  await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
  await userEvent.click(confirm);
  expect(box(field.id)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Restore Code" }));
  expect(box(retired.id)).toBeTruthy();
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method)).toHaveLength(0);
  await userEvent.click(saveButton());
  const calls = fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
  expect(calls).toHaveLength(1);
  expect(JSON.parse(String(calls[0]?.[1]?.body)).command).toMatchObject({
    retire: [field.id],
    restore: [retired.id],
  });
});

it("warns before leaving a changed layout and lets the user keep editing", async () => {
  const onCancel = vi.fn();
  mount({ onCancel });
  await userEvent.click(tile("text"));
  await userEvent.click(screen.getByRole("button", { name: "Back to Layouts" }));
  expect(
    screen.getByRole("alertdialog", { name: "You have not saved your changes." }),
  ).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Stay Here" }));
  expect(labelInput()).toBeTruthy();
  expect(onCancel).not.toHaveBeenCalled();
});

it("shows a server refusal on the new box and keeps typed values for retry", async () => {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const { command } = JSON.parse(String(init.body)) as { command: LayoutSaveCommand };
    const id = command.create[0]?.tempId ?? "";
    return Response.json(
      {
        message: "Check the highlighted fields.",
        details: {
          fields: { [id]: ["The API name is already in use."] },
        },
      },
      { status: 400 },
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  mount();
  await userEvent.click(tile("text"));
  await userEvent.type(labelInput(), "Equipment Code");
  await userEvent.click(saveButton());
  const input = labelInput();
  await waitFor(() => expect(document.activeElement).toBe(input));
  expect(
    within(input.closest("[data-field-id]") as HTMLElement).getByRole("alert").textContent,
  ).toBe("The API name is already in use.");
  expect(input).toHaveProperty("value", "Equipment Code");
  expect(saveButton()).toHaveProperty("disabled", false);
});

it("opens the selected layout and asks before discarding changes when switching back", async () => {
  const alternate = {
    ...mockLayout,
    id: "alternate",
    label: "Inspection",
    sections: [
      { ...mockLayout.sections[0], id: "alternate-sec", label: "Inspection Details" },
    ] as LayoutDefinition["sections"],
  };
  mount({ layouts: [mockLayout, alternate] });
  await userEvent.click(screen.getByRole("button", { name: "Standard" }));
  await userEvent.click(screen.getByRole("button", { name: "Inspection" }));
  expect(sectionName("Inspection Details")).toBeTruthy();
  await userEvent.click(tile("text"));
  await userEvent.click(screen.getByRole("button", { name: "Inspection" }));
  await userEvent.click(screen.getByRole("button", { name: "Standard" }));
  await userEvent.click(screen.getByRole("button", { name: "Yes, Leave Page" }));
  await waitFor(() => expect(sectionName("Lead Information")).toBeTruthy());
  expect(screen.queryByRole("textbox", { name: "Field label" })).toBeNull();
});

it("stages a field's global set in the batch without writing from the properties dialog", async () => {
  const field: CustomizationField = {
    ...mockFields[0],
    id: "condition",
    apiName: "Condition",
    label: "Condition",
    dataType: "picklist",
    picklist: [{ displayValue: "Open", storedValue: "Open" }],
  } as CustomizationField;
  const layout = {
    ...mockLayout,
    sections: mockLayout.sections.map((section) =>
      section.id === "sec-other"
        ? { ...section, fields: [field.id], columns: [[field.id]] }
        : section,
    ),
  };
  const fetched = vi.fn(async (_path: string, _init?: RequestInit) =>
    Response.json({}, { status: 500 }),
  );
  vi.stubGlobal("fetch", fetched);
  mount({ fields: [...mockFields, field], initialLayout: layout });
  await userEvent.click(fieldMenu("Condition"));
  await userEvent.click(screen.getByRole("button", { name: "Edit Properties" }));
  const dialog = screen.getByRole("dialog", { name: "Edit Condition" });
  const asSet = within(dialog).getByRole("button", { name: "Save as global set" });
  await userEvent.click(asSet);
  await userEvent.click(within(dialog).getByRole("button", { name: "Save as global set" }));
  expect(fetched).not.toHaveBeenCalled();
  await userEvent.click(saveButton());
  const body = fetched.mock.calls[0]?.[1]?.body;
  expect(JSON.parse(String(body)).command).toMatchObject({
    patch: [{ fieldId: field.id, setName: "Condition" }],
  });
});

it("drops in empty canvas space, in the lower half of a section, and back on the palette", async () => {
  mount();
  const surface = canvas();
  drop(screen.getByRole("button", { name: "New Section" }), surface, { x: 540, y: 670 });
  await waitFor(() => expect(document.activeElement).toBe(sectionName("New Section")));
  expect([...surface.querySelectorAll("[data-section]")].at(-1)).toBe(
    sectionName("New Section").closest("[data-section]"),
  );
  const first = surface.querySelector('[data-section="sec-info"]');
  const tail = screen.getByRole("button", { name: "Move section New Section" });
  if (!first) throw new Error("Missing section");
  drop(tail, first, { x: 620, y: 238 });
  expect([...surface.querySelectorAll("[data-section]")][1]).toBe(
    sectionName("New Section").closest("[data-section]"),
  );

  const email = box("field:Email");
  const palette = document.querySelector("[data-layout-palette]");
  if (!email || !palette) throw new Error("Missing field or palette");
  drop(email, palette);
  const unused = screen.getByRole("button", { name: "Add Email to layout" });
  expect(box("field:Email")).toBeNull();
  drop(unused, surface, { x: 720, y: 680 });
  expect(column("sec-other", 0).lastElementChild?.previousElementSibling).toBe(box("field:Email"));
});

it("updates the drop marker under a stationary pointer during edge scrolling", () => {
  const layout = {
    ...mockLayout,
    sections: [
      ...mockLayout.sections,
      { id: "extra", label: "Extra", columnCount: 1, columns: [[]], fields: [] },
    ],
  };
  mount({ initialLayout: layout });
  const surface = canvas();
  Object.defineProperties(surface, {
    clientHeight: { value: 540 },
    scrollHeight: { value: 900 },
  });
  canvasGeometry(540);
  const frames: FrameRequestCallback[] = [];
  const schedule = vi
    .spyOn(window, "requestAnimationFrame")
    .mockImplementation((next) => frames.push(next));
  const dataTransfer = transfer();
  const newSection = screen.getByRole("button", { name: "New Section" });
  fireEvent.dragStart(newSection, { dataTransfer });
  dragAt("dragover", surface, dataTransfer, 520, 570);
  expect(surface.querySelector("[data-drop-active]")?.getAttribute("data-section-drop")).toBe("2");
  for (let step = 0; step < 4; step++) {
    const tick = frames.shift();
    if (!tick) throw new Error("Missing animation frame");
    act(() => tick(performance.now() + 200));
  }
  expect(surface.scrollTop).toBeGreaterThan(18);
  expect(surface.querySelector("[data-drop-active]")?.getAttribute("data-section-drop")).toBe("3");
  schedule.mockRestore();
  dragAt("drop", surface, dataTransfer, 520, 570);
  expect([...surface.querySelectorAll("[data-section]")].at(-1)).toBe(
    sectionName("New Section").closest("[data-section]"),
  );
});

it("edits and stages addresses as whole fields without exposing their parts", async () => {
  const address: CustomizationField = {
    ...mockFields[0],
    id: "saved-address",
    apiName: "Site",
    label: "Site",
    dataType: "address",
    massUpdate: false,
    readOnly: true,
  } as CustomizationField;
  const part: CustomizationField = {
    ...address,
    id: "saved-address:City",
    apiName: "Site_City",
    label: "Site - City",
    dataType: "text",
    readOnly: false,
    addressPart: { parent: "Site", suffix: "City" },
  };
  const retired: CustomizationField = {
    ...address,
    id: "retired-address",
    apiName: "Archive",
    label: "Archive",
    lifecycle: "retired",
  };
  const layout = {
    ...mockLayout,
    sections: mockLayout.sections.map((section) =>
      section.id === "sec-other"
        ? { ...section, fields: [address.id], columns: [[address.id]] }
        : section,
    ),
  };
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method ? Response.json({}, { status: 500 }) : Response.json({ uses: [] }),
  );
  vi.stubGlobal("fetch", fetchMock);
  mount({ fields: [...mockFields, address, part], retired: [retired], initialLayout: layout });

  expect(screen.queryByText(part.label)).toBeNull();
  expect(screen.queryByRole("button", { name: `Add ${part.label} to layout` })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Address" }));
  const addressLabel = screen
    .getAllByRole<HTMLInputElement>("textbox", { name: "Field label" })
    .find((input) => input.value === "");
  if (!addressLabel) throw new Error("Missing new address");
  await waitFor(() => expect(document.activeElement).toBe(addressLabel));
  await userEvent.type(addressLabel, "Delivery");
  await userEvent.click(fieldMenu("Delivery"));
  await userEvent.click(screen.getByRole("button", { name: "Edit Properties" }));
  const properties = screen.getByRole("dialog", { name: "New Custom Field" });
  await userEvent.type(
    within(properties).getByRole("textbox", { name: "Help text" }),
    "Loading entrance",
  );
  await userEvent.click(within(properties).getByRole("checkbox", { name: "Required" }));
  await userEvent.click(within(properties).getByRole("button", { name: "Done" }));

  await userEvent.click(tile("text"));
  const scalarLabel = screen
    .getAllByRole<HTMLInputElement>("textbox", { name: "Field label" })
    .find((input) => input.value === "");
  if (!scalarLabel) throw new Error("Missing new text field");
  await waitFor(() => expect(document.activeElement).toBe(scalarLabel));
  await userEvent.type(scalarLabel, "Delivery City");
  await userEvent.click(fieldMenu("Site"));
  await userEvent.click(screen.getByRole("button", { name: "Remove Field" }));
  const confirm = await screen.findByRole("button", { name: "Delete Field" });
  await waitFor(() => expect(confirm).toHaveProperty("disabled", false));
  await userEvent.click(confirm);
  await userEvent.click(screen.getByRole("button", { name: "Restore Archive" }));
  expect(box(address.id)).toBeNull();
  expect(box(retired.id)).toBeTruthy();
  expect(box(part.id)).toBeNull();
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method)).toHaveLength(0);

  await userEvent.click(saveButton());
  const writes = fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
  expect(writes).toHaveLength(1);
  const { command } = JSON.parse(String(writes[0]?.[1]?.body)) as { command: LayoutSaveCommand };
  expect(command).toMatchObject({
    create: [
      {
        field: {
          dataType: "address",
          apiName: "Delivery",
          required: true,
          tooltip: "Loading entrance",
        },
      },
      { field: { dataType: "text", apiName: "Delivery_City1" } },
    ],
    retire: [address.id],
    restore: [retired.id],
  });
  const placed = command.layout.sections.flatMap(({ columns }) => columns.flat());
  expect(placed).not.toContain(part.id);
  expect(placed).toContain(retired.id);
});

it("bulk adds radio options in the layout properties, enforces the limit, and saves once", async () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({}, { status: 500 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  mount();
  await userEvent.click(tile("radio"));
  const properties = screen.getByRole("dialog", { name: "New Custom Field" });
  await userEvent.type(
    within(properties).getByRole("textbox", { name: "Field label" }),
    "Priority",
  );
  await userEvent.click(within(properties).getByRole("button", { name: "Add Options in Bulk" }));
  const bulk = screen.getByRole("dialog", { name: "Add Options in Bulk" });
  const lines = within(bulk).getByRole("textbox");
  fireEvent.change(lines, { target: { value: "Low\nNormal\nHigh\nUrgent" } });
  await userEvent.click(within(bulk).getByRole("button", { name: "Add" }));
  expect(within(bulk).getByRole("alert").textContent).toBe(
    "A radio field can have at most 3 options.",
  );
  fireEvent.change(lines, { target: { value: "Low\nNormal\nHigh" } });
  await userEvent.click(within(bulk).getByRole("button", { name: "Add" }));
  expect(screen.queryByRole("dialog", { name: "Add Options in Bulk" })).toBeNull();
  await userEvent.click(within(properties).getByRole("button", { name: "Done" }));
  expect(fetchMock).not.toHaveBeenCalled();
  await userEvent.click(saveButton());
  const { command } = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(command.create[0].field.picklist).toEqual([
    { displayValue: "Low", storedValue: "Low" },
    { displayValue: "Normal", storedValue: "Normal" },
    { displayValue: "High", storedValue: "High" },
  ]);
});

it("keeps an address edit when another tab renames its API name and the layout refreshes", async () => {
  const address: CustomizationField = {
    ...mockFields[0],
    id: "address-id",
    apiName: "Old_Site",
    label: "Site",
    dataType: "address",
    massUpdate: false,
  } as CustomizationField;
  const layout = {
    ...mockLayout,
    sections: mockLayout.sections.map((section) =>
      section.id === "sec-other"
        ? { ...section, fields: [address.id], columns: [[address.id]] }
        : section,
    ),
  };
  const fetchMock = vi
    .fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(Response.json({ code: "SCHEMA_REVISION_MISMATCH" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({}, { status: 500 }));
  vi.stubGlobal("fetch", fetchMock);
  const view = mount({ fields: [...mockFields, address], initialLayout: layout });
  await userEvent.clear(labelInput());
  await userEvent.type(labelInput(), "Site revised");
  await userEvent.click(saveButton());
  expect(await screen.findByText(/The layout changed since this page loaded/)).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
  view.rerender(
    <LayoutEditor
      orgSlug="acme"
      module="Leads"
      initialLayout={layout}
      initialRevision="v1:1"
      fields={[...mockFields, { ...address, apiName: "New_Site" }]}
      onCancel={vi.fn()}
    />,
  );
  expect(labelInput().getAttribute("value")).toBe("Site revised");
  await userEvent.click(saveButton());
  expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
    expectedRevision: "v1:1",
    command: { patch: [{ fieldId: address.id, properties: { label: "Site revised" } }] },
  });
});
