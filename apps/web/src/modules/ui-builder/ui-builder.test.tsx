import { build } from "@crm/core/canvas/build";
import { NotFoundError } from "@crm/core/errors";
import type { QueryResult } from "@crm/core/queries";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import type { ComponentRow } from "@crm/core/ui-components";
import {
  type ComponentDefinition,
  type ComponentElement,
  componentProblems,
  emptyComponent,
  type UiComponent,
} from "@crm/core/ui-components/model";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { PreferenceProvider } from "@/lib/preferences";
import { render } from "@/test/render";
import * as actions from "./actions";
import { ComponentEditor } from "./component-editor";
import { ComponentTab, RecordComponents } from "./component-host";
import { ComponentList } from "./component-list";
import { ComponentView } from "./component-view";
import * as api from "./run-api";
import { elementDraft, TEMPLATES, templateOf } from "./templates";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));
vi.mock("./run-api", () => ({
  fetchRecordComponents: vi.fn(),
  openComponent: vi.fn(),
  askComponent: vi.fn(),
}));
vi.mock("./actions", () => ({
  createComponent: vi.fn(),
  saveComponentDraft: vi.fn(),
  publishComponent: vi.fn(),
  deleteComponent: vi.fn(),
  loadComponentVersions: vi.fn(),
  loadComponentVersion: vi.fn(),
  placeComponent: vi.fn(),
  removeComponentPlace: vi.fn(),
  loadPlaceFields: vi.fn(),
}));
beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

const ctx = {
  ...{ orgId: "ui-org", orgSlug: "acme", orgName: "Acme", userId: "u1" },
  role: "admin" as const,
};
const inApp = (children: React.ReactNode) => (
  <ApiProvider
    orgSlug="acme"
    service={createClientRecordService(createFixtureRecordService(ctx), {
      listUsers: async () => [],
    })}
  >
    {children}
  </ApiProvider>
);
const sheet = (
  elements: readonly ComponentElement[],
  more: Partial<ComponentDefinition> = {},
): ComponentDefinition => ({
  ...emptyComponent(),
  design: build({ gap: 8, maxWidth: null }, [
    {
      type: "text",
      content: { text: "{{ people.count }} people for {{ search.value || 'all' }}" },
    },
    ...elements.map(elementDraft),
  ]),
  ...more,
});
const search: ComponentElement = {
  ...{ kind: "input", key: "search", label: { text: "Search for", tr: "Aranan" }, input: "text" },
  ...{ options: [], start: "" },
};
const table: ComponentElement = {
  kind: "table",
  key: "rows",
  query: "people",
  columns: [],
  rows: 2,
};
const press = (label: string, ...todo: Extract<ComponentElement, { kind: "button" }>["actions"]) =>
  ({ kind: "button", label: { text: label }, look: "secondary", actions: todo }) as const;
const people: ComponentDefinition["queries"][number] = {
  ...{ name: "people", query: "By_name", params: { name: "{{ search.value }}" } },
  ...{ run: "event", onLoad: false, delay: 0 },
};
const answer = (...names: string[]): QueryResult => ({
  columns: [
    { key: "id", field: null },
    { key: "Name", field: null },
  ],
  rows: names.map((name) => [`id-${name}`, name]),
  more: false,
});
const from = { kind: "place", id: "p1" } as const;

it("works as a page: it asks, shows, chooses, fills and opens", async () => {
  const user = userEvent.setup();
  const definition = sheet(
    [
      search,
      table,
      press("Find", { do: "set", input: "search", value: "Ada" }, { do: "run", query: "people" }),
      press("Open", { do: "record", module: "Leads", record: "{{ rows.selected.id }}" }),
      press("Site", { do: "link", address: "https://example.com/?q={{ search.value }}" }),
      press("Bad", { do: "link", address: "{{ search.value }}" }),
    ],
    { queries: [people] },
  );
  vi.mocked(api.askComponent).mockResolvedValue(answer("Ada", "Ali", "Can"));
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  render(
    inApp(
      <ComponentView
        orgSlug="acme"
        from={from}
        opened={{ name: "People", definition, arguments: {} }}
      />,
    ),
  );
  expect(screen.getByText("0 people for all")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Open" }));
  expect(router.push).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Find" }));
  // The query gets what the step before has just filled in.
  expect(api.askComponent).toHaveBeenCalledWith("acme", from, "people", { name: "Ada" });
  await screen.findByText("3 people for Ada");
  expect(screen.queryByText("Can")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("radio", { name: "Choose row 1" }));
  await user.click(screen.getByRole("button", { name: "Open" }));
  expect(router.push).toHaveBeenCalledWith("/crm/acme/tab/Leads/id-Can");

  await user.clear(screen.getByLabelText("Search for"));
  await user.type(screen.getByLabelText("Search for"), "a&b");
  await user.click(screen.getByRole("button", { name: "Site" }));
  expect(open).toHaveBeenCalledWith(
    "https://example.com/?q=a%26b",
    "_blank",
    "noopener,noreferrer",
  );
  await user.clear(screen.getByLabelText("Search for"));
  await user.type(screen.getByLabelText("Search for"), "javascript:alert(1)");
  await user.click(screen.getByRole("button", { name: "Bad" }));
  expect(open).toHaveBeenCalledTimes(1);
  open.mockRestore();
});

it("opens nothing after a search that failed, and starts with the person who looks", async () => {
  const user = userEvent.setup();
  const definition = sheet(
    [
      { ...search, start: "{{ user.id }}" } as ComponentElement,
      table,
      press("Find", { do: "run", query: "people" }),
      press("Open", { do: "record", module: "Leads", record: "{{ rows.selected.id }}" }),
    ],
    { queries: [people] },
  );
  vi.mocked(api.askComponent)
    .mockResolvedValueOnce(answer("Ada"))
    .mockRejectedValueOnce(new Error("offline"));
  render(
    inApp(
      <PreferenceProvider orgSlug="acme" userId="u1">
        <ComponentView
          orgSlug="acme"
          from={from}
          opened={{ name: "People", definition, arguments: {} }}
        />
      </PreferenceProvider>,
    ),
  );
  expect(screen.getByLabelText<HTMLInputElement>("Search for").value).toBe("u1");
  await user.click(screen.getByRole("button", { name: "Find" }));
  await user.click(await screen.findByRole("radio", { name: "Choose row 1" }));
  await user.click(screen.getByRole("button", { name: "Find" }));
  await waitFor(() => expect(screen.queryByRole("radio")).toBeNull());
  await user.click(screen.getByRole("button", { name: "Open" }));
  expect(router.push).not.toHaveBeenCalled();
});

it("shows text of people and answers as text, never as markup", async () => {
  vi.mocked(api.askComponent).mockResolvedValue(answer("<img src=x onerror=alert(1)>"));
  const { container } = render(
    inApp(
      <ComponentView
        orgSlug="acme"
        from={from}
        opened={{
          ...{ name: "People", arguments: {} },
          definition: sheet([{ ...search, start: "<b>x</b>" } as ComponentElement, table], {
            queries: [{ ...people, run: "auto", onLoad: true }],
          }),
        }}
      />,
    ),
  );
  await screen.findByText("<img src=x onerror=alert(1)>");
  expect(screen.getByText("1 people for <b>x</b>")).toBeTruthy();
  expect(container.querySelector("img, b")).toBeNull();
});

it("stands on a record and in the menu, and says when it is gone", async () => {
  vi.mocked(api.fetchRecordComponents).mockResolvedValue([{ id: "p1", title: "Orders" }]);
  vi.mocked(api.openComponent).mockResolvedValue({
    ...{ name: "Orders", definition: sheet([search]), arguments: {} },
  });
  render(inApp(<RecordComponents orgSlug="acme" module="Leads" recordId="7" />));
  await screen.findByRole("region", { name: "Orders" });
  await screen.findByLabelText("Search for");
  expect(api.openComponent).toHaveBeenCalledWith("acme", { from, recordId: "7" });
  cleanup();
  vi.mocked(api.openComponent).mockRejectedValue(new Error("gone"));
  render(<ComponentTab orgSlug="acme" id="p1" name="Orders" />);
  await screen.findByText("This could not be loaded.");
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(api.openComponent).toHaveBeenCalledTimes(3);
});

const component: UiComponent = {
  ...{ id: "c1", name: "People", apiName: "People", description: "", draft: emptyComponent() },
  ...{ published: null, version: 0, revision: 1, createdBy: "u1", updatedBy: "u1" },
  ...{ createdAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-01T09:00:00.000Z" },
};
const stored = [{ apiName: "By_name", name: "By name", params: ["name"], columns: ["id", "Name"] }];
const editor = (change: Partial<UiComponent> = {}) =>
  render(
    inApp(
      <ComponentEditor
        orgSlug="acme"
        component={{ ...component, ...change }}
        places={[]}
        stored={stored}
        users={[{ id: "u1", name: "Ada" }]}
        profiles={[{ id: "s", name: "Standard" }]}
      />,
    ),
  );

it("builds from a template, tells what is missing and publishes with a note", async () => {
  const user = userEvent.setup();
  editor();
  await user.click(await screen.findByRole("button", { name: "Use Module list" }));
  await user.click(screen.getByRole("button", { name: "Review and Publish" }));
  let dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("button", { name: "Publish" })).toHaveProperty("disabled", true);
  await user.click(dialog.getByRole("button", { name: '"records" has no module.' }));
  const inspector = within(screen.getByRole("complementary", { name: /Settings of the chosen/ }));
  await user.selectOptions(inspector.getByLabelText("Module"), "Leads");
  await user.click(screen.getByRole("button", { name: "Layers" }));
  await user.click(screen.getByRole("treeitem", { name: /Button: New record/ }));
  await user.selectOptions(inspector.getByLabelText("Module"), "Leads");

  vi.mocked(actions.publishComponent).mockImplementation(async (_org, _id, _revision, input) => ({
    ok: true,
    value: { ...component, draft: null, published: input.definition, version: 1, revision: 2 },
  }));
  await user.click(screen.getByRole("button", { name: "Review and Publish" }));
  dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("Part: List of a module: records — added")).toBeTruthy();
  await user.type(dialog.getByLabelText("Note on this version"), "First");
  await user.click(dialog.getByRole("button", { name: "Publish" }));
  const [, id, revision, sent, note] = vi.mocked(actions.publishComponent).mock.calls[0] ?? [];
  expect([id, revision, note]).toEqual(["c1", 1, "First"]);
  expect(sent && componentProblems(sent.definition)).toEqual([]);
  await screen.findByText(/SlyteUI · Published/);
  expect(screen.getByRole("button", { name: "Save as Draft" })).toHaveProperty("disabled", true);
});

it("connects a query to an input, saves a draft and keeps the work when that fails", async () => {
  const user = userEvent.setup();
  editor();
  await user.click(await screen.findByRole("button", { name: "Use Blank page" }));
  await user.click(screen.getByRole("button", { name: "Text box" }));
  await user.click(screen.getByRole("button", { name: "Queries" }));
  await user.click(screen.getByRole("button", { name: "Add query" }));
  await user.selectOptions(screen.getByLabelText("Stored query"), "By_name");
  await user.click(screen.getByLabelText("Parameter name"));
  await user.paste("{{ input1.value }}");
  vi.mocked(actions.saveComponentDraft).mockResolvedValueOnce({
    ...{ ok: false, message: "Somebody else has changed this component.", fields: {} },
  });
  await user.click(screen.getByRole("button", { name: "Save as Draft" }));
  await screen.findByText("Somebody else has changed this component.");
  vi.mocked(actions.saveComponentDraft).mockImplementation(async (_o, _i, _r, input) => ({
    ok: true,
    value: { ...component, draft: input.definition, revision: 2 },
  }));
  await user.click(screen.getByRole("button", { name: "Save as Draft" }));
  await waitFor(() => expect(actions.saveComponentDraft).toHaveBeenCalledTimes(2));
  expect(vi.mocked(actions.saveComponentDraft).mock.calls[1]?.[3].definition.queries).toEqual([
    {
      ...{ name: "query1", query: "By_name", params: { name: "{{ input1.value }}" } },
      ...{ run: "auto", onLoad: true, delay: 300 },
    },
  ]);
  await user.click(screen.getByRole("button", { name: "Variables" }));
  expect(screen.getByText("{{ query1.result }}")).toBeTruthy();
});

it("runs what is on the screen before anything is saved", async () => {
  const user = userEvent.setup();
  vi.mocked(api.askComponent).mockResolvedValue(answer("Ada"));
  editor({
    draft: sheet([table], {
      variables: [{ name: "who", label: "Who", type: "text", required: true, sample: "Ada" }],
      queries: [{ ...people, params: { name: "{{ who }}" }, run: "auto", onLoad: true }],
    }),
  });
  await user.click(await screen.findByRole("button", { name: "Run" }));
  await screen.findByText("1 people for all");
  expect(api.askComponent).toHaveBeenCalledWith("acme", { kind: "trial", id: "c1" }, "By_name", {
    name: "Ada",
  });
});

it("puts a published component on a module with a field for its variable", async () => {
  const user = userEvent.setup();
  vi.mocked(actions.loadPlaceFields).mockResolvedValue({
    ok: true,
    value: [{ apiName: "Company", label: "Company", custom: false }],
  });
  vi.mocked(actions.placeComponent).mockResolvedValue({ ok: true, value: [] });
  const definition = sheet([search], {
    variables: [{ name: "who", label: "Who", type: "text", required: true, sample: "" }],
  });
  editor({ draft: null, published: definition, version: 1 });
  await user.click(await screen.findByRole("button", { name: "Places (0)" }));
  const add = () => screen.getByRole("button", { name: "Add" });
  expect(add()).toHaveProperty("disabled", true);
  await user.selectOptions(screen.getByLabelText("Source of Who"), "field");
  await waitFor(() => screen.getByRole("option", { name: "Company" }));
  await user.selectOptions(screen.getByLabelText("Field for Who"), "Company");
  await user.click(add());
  expect(actions.placeComponent).toHaveBeenCalledWith("acme", "c1", {
    ...{ kind: "record", target: "Leads", title: "People", profileIds: ["s"] },
    arguments: { who: { kind: "field", field: "Company" } },
  });
});

const row = (change: Partial<ComponentRow> = {}): ComponentRow => ({
  ...component,
  ...{ draft: true, published: false, uses: [] },
  ...change,
});

it("opens the creation dialog from the illustrated start screen", async () => {
  const { container } = render(<ComponentList orgSlug="acme" components={[]} users={[]} />);
  const title = screen.getByRole("heading", { name: "SlyteUI" });
  const drawing = container.querySelector('svg[width="460"][height="360"][aria-hidden="true"]');
  expect(drawing?.compareDocumentPosition(title)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  await userEvent.setup().click(screen.getByRole("button", { name: "Create Component" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
});

it("lists components, creates one and refuses to delete one in use", async () => {
  const user = userEvent.setup();
  render(
    <ComponentList
      orgSlug="acme"
      components={[row({ published: true, version: 3, uses: [{ kind: "tab", title: "Folk" }] })]}
      users={[]}
    />,
  );
  expect(screen.getByText("Published, with changes")).toBeTruthy();
  expect(screen.getByText("Menu: Folk")).toBeTruthy();
  vi.mocked(actions.deleteComponent).mockResolvedValue({
    ...{ ok: false, message: "This component is in use: Folk.", fields: {} },
  });
  await user.click(screen.getByRole("button", { name: "More actions for People" }));
  await user.click(screen.getByRole("menuitem", { name: "Delete" }));
  const dialog = within(screen.getByRole("alertdialog"));
  await user.click(dialog.getByRole("button", { name: "Delete" }));
  await dialog.findByText("This component is in use: Folk.");
  await user.click(dialog.getByRole("button", { name: "Cancel" }));

  vi.mocked(actions.createComponent).mockResolvedValue({ ok: true, value: "c9" });
  await user.click(screen.getByRole("button", { name: "Create Component" }));
  const save = screen.getByRole("button", { name: "Save" });
  expect(save).toHaveProperty("disabled", true);
  await user.type(screen.getByLabelText("Name *"), "Open orders");
  expect(screen.getByLabelText("API Name *")).toHaveProperty("value", "Open_orders");
  await user.click(save);
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/crm/acme/settings/ui-builder/c9"));
});

it("starts from templates that lack nothing but choices", () => {
  for (const id of TEMPLATES)
    for (const { code } of componentProblems(templateOf(id, [])))
      expect(["noQuery", "noModule"]).toContain(code);
  expect(componentProblems(templateOf("search", stored))).toEqual([]);
});

it("shows a clear message when the component of a web tab is unavailable", async () => {
  vi.mocked(api.openComponent).mockRejectedValue(new NotFoundError());
  render(<ComponentTab orgSlug="acme" id="tab1" name="Orders" from="web_tab" />);
  expect(
    await screen.findByText("This component is unpublished or has been deleted."),
  ).toBeTruthy();
  expect(api.openComponent).toHaveBeenCalledWith("acme", { from: { kind: "web_tab", id: "tab1" } });
});

it.each([
  ["en", "Records"],
  ["tr", "Kayıtlar"],
] as const)(
  "uses theme colors for the stored ready design and preserves custom colors in %s",
  (language, title) => {
    const definition = templateOf("module", []);
    const first = definition.design.root[0] ?? "";
    const part = definition.design.nodes[first];
    if (part?.type !== "text") throw new Error("Missing ready design heading.");
    const renderDesign = (color: string, background: string, explicitColors?: true) =>
      inApp(
        <LanguageProvider language={language}>
          <ComponentView
            orgSlug="acme"
            from={from}
            opened={{
              name: "People",
              arguments: {},
              definition: {
                ...definition,
                explicitColors,
                design: {
                  ...definition.design,
                  page: { ...definition.design.page, style: { background } },
                  nodes: {
                    ...definition.design.nodes,
                    [first]: { ...part, style: { ...part.style, color } },
                  },
                },
              },
            }}
          />
        </LanguageProvider>,
      );
    const { rerender } = render(renderDesign("#313949", "#ffffff"));
    const heading = screen.getByText(title);
    const sheet = heading.closest<HTMLElement>(".canvas-sheet.ui-component");
    expect(sheet).not.toBeNull();
    expect(heading.style.color).toBe("");
    expect(sheet?.style.backgroundColor).toBe("");

    rerender(renderDesign("#e05817", "#1c4872"));
    expect(heading.style.color).toBe("rgb(224, 88, 23)");
    expect(sheet?.style.backgroundColor).toBe("rgb(28, 72, 114)");

    rerender(renderDesign("#313949", "#ffffff", true));
    expect(heading.style.color).toBe("rgb(49, 57, 73)");
    expect(sheet?.style.backgroundColor).toBe("rgb(255, 255, 255)");
  },
);
