// @vitest-environment jsdom
import type {
  CustomizationField,
  LayoutDefinition,
  LayoutSaveCommand,
} from "@crm/core/customization";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

function drop(source: Element, target: Element) {
  const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
  fireEvent.dragStart(source, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer, clientY: 100 });
  expect(
    target.closest("[data-drop-active]") ?? target.querySelector("[data-drop-active]"),
  ).toBeTruthy();
  fireEvent.drop(target, { dataTransfer });
  fireEvent.dragEnd(source, { dataTransfer });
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
