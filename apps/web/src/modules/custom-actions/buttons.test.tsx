import type { ButtonOutcome, CustomButton, OfferedButton } from "@crm/core/custom-actions";
import { NotFoundError } from "@crm/core/errors";
import { emptyComponent } from "@crm/core/ui-components/model";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RelatedListCard } from "@/components/records/detail/related-list-card";
import { RowActionsMenu } from "@/components/records/row-actions-menu";
import { ComponentWindow } from "@/modules/ui-builder/open-component";
import { openComponent } from "@/modules/ui-builder/run-api";
import { render } from "@/test/render";
import * as api from "./api";
import { ButtonForm } from "./button-form";
import { ButtonsScreen } from "./buttons-screen";
import {
  ButtonRow,
  type PlacedButtons,
  PlacedButtonsProvider,
  useCustomButtons,
} from "./placed-buttons";
import type { ButtonSettingsData } from "./port";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));
vi.mock("./api", () => ({
  fetchButtons: vi.fn(),
  fetchButtonAddress: vi.fn(),
  startButton: vi.fn(),
}));
vi.mock("@/modules/ui-builder/run-api", () => ({ openComponent: vi.fn(), askComponent: vi.fn() }));
vi.mock("./open-address", () => ({ openAddress: vi.fn(async (ask) => void (await ask())) }));

const data: ButtonSettingsData = {
  fields: [{ apiName: "Company", label: "Company", custom: false }],
  profiles: [{ id: "p1", name: "Administrator" }],
  names: { u1: "Ada" },
  layouts: [{ id: "standard", label: "Standard" }],
  webTabs: [{ id: "w1", name: "Intranet" }],
  components: [
    {
      ...{ id: "c1", name: "Orders" },
      variables: [
        { name: "company", label: "Company name", type: "text", required: true, sample: "" },
      ],
    },
  ],
  kiosks: [
    { id: "k1", name: "Visit", module: null },
    { id: "k2", name: "Check lead", module: "Leads" },
  ],
  functions: [
    {
      id: "f1",
      name: "Count",
      arguments: [
        { name: "ids", type: "list", value: null },
        { name: "lead", type: "record", value: null },
        { name: "city", type: "string", value: "Rize" },
      ],
    },
  ],
};
const button: CustomButton = {
  id: "b1",
  module: "Leads",
  name: "Track",
  description: "",
  action: "url",
  url: "https://example.com",
  webTabId: null,
  functionId: null,
  functionArguments: [],
  kioskId: null,
  encoding: "UTF-8",
  place: "related",
  layoutIds: [],
  relatedList: "notes",
  profileIds: ["p1"],
  revision: 2,
  updatedBy: "u1",
  updatedAt: "2026-12-01T09:00:00.000Z",
};
const offered = (id: string, extra: Partial<OfferedButton> = {}): OfferedButton => ({
  id,
  name: `Button ${id}`,
  description: "",
  action: "url",
  place: "row",
  relatedList: null,
  webTabId: null,
  opensTab: true,
  ...extra,
});
const save = vi.fn();

beforeEach(() => save.mockResolvedValue({ status: "success" }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const form = (stored: CustomButton | null) =>
  render(<ButtonForm orgSlug="acme" module="Leads" data={data} button={stored} save={save} />);

it("asks step by step and saves once everything is there", async () => {
  const user = userEvent.setup();
  form(null);
  const submit = () => screen.getByRole("button", { name: "Save" });
  await user.type(screen.getByLabelText("Button Name *"), "Track");
  for (const name of ["Open a Widget", "Client Script", "Execution Prompt"])
    expect(screen.getByRole("radio", { name })).toHaveProperty("disabled", true);
  expect(screen.queryByRole("radio", { name: "In Record" })).toBeNull();
  await user.click(screen.getByRole("radio", { name: "Invoke a URL" }));
  expect(screen.getByRole("radio", { name: "In Wizards" })).toHaveProperty("disabled", true);
  await user.click(screen.getByRole("radio", { name: "In List" }));
  await user.click(screen.getByRole("radio", { name: "Utility Menu" }));
  expect(screen.queryByRole("button", { name: "Insert field" })).toBeNull();
  await user.click(screen.getByRole("radio", { name: "In Record" }));
  await user.click(screen.getByRole("radio", { name: "Details" }));
  await user.type(screen.getByLabelText("URL *"), "https://example.com/?q=#");
  await user.click(screen.getByRole("button", { name: "Company" }));
  await user.click(screen.getByRole("button", { name: /Select Profile/ }));
  await user.click(await screen.findByRole("option", { name: "Administrator" }));
  await user.keyboard("{Escape}");
  expect(submit()).toHaveProperty("disabled", true);
  await user.click(screen.getByRole("button", { name: /Button Action Layout/ }));
  await user.click(await screen.findByRole("option", { name: "Standard" }));
  await user.keyboard("{Escape}");
  await user.click(submit());
  expect(save).toHaveBeenCalledWith(null, {
    name: "Track",
    description: "",
    action: "url",
    url: `https://example.com/?q=${"$"}{Leads.Company}`,
    webTabId: null,
    functionId: null,
    functionArguments: [],
    kioskId: null,
    componentId: null,
    componentArguments: {},
    encoding: "UTF-8",
    place: "details",
    layoutIds: ["standard"],
    relatedList: null,
    profileIds: ["p1"],
  });
  await waitFor(() =>
    expect(router.push).toHaveBeenCalledWith("/crm/acme/settings/modules/Leads/buttons"),
  );
});

it("opens a component with a field for its variable, from one record only", async () => {
  const user = userEvent.setup();
  form({ ...button, action: "component", url: "" });
  const submit = () => screen.getByRole("button", { name: "Save" });
  await user.selectOptions(screen.getByLabelText(/^Component \*/), "c1");
  expect(submit()).toHaveProperty("disabled", true);
  await user.selectOptions(screen.getByLabelText("Source of Company name"), "field");
  await user.selectOptions(screen.getByLabelText("Field for Company name"), "Company");
  await user.click(submit());
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ id: "b1" }),
    expect.objectContaining({
      componentId: "c1",
      componentArguments: { company: { kind: "field", field: "Company" } },
    }),
  );
  await user.click(screen.getByRole("radio", { name: "In List" }));
  expect(screen.getByRole("radio", { name: "Mass Action Menu" })).toHaveProperty("disabled", true);
});

it("asks before Cancel drops changes", async () => {
  const user = userEvent.setup();
  form(button);
  expect(screen.getByLabelText("Related List *")).toHaveProperty("value", "notes");
  await user.type(screen.getByLabelText("Button Name *"), "!");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(router.push).not.toHaveBeenCalled();
  expect(await screen.findByRole("alertdialog")).toBeTruthy();
});

it("shows no table without buttons, and place and list with them", () => {
  const remove = vi.fn();
  const { unmount } = render(
    <ButtonsScreen orgSlug="acme" module="Leads" data={data} buttons={[]} remove={remove} />,
  );
  expect(screen.queryByRole("table")).toBeNull();
  unmount();
  render(
    <ButtonsScreen orgSlug="acme" module="Leads" data={data} buttons={[button]} remove={remove} />,
  );
  expect(screen.getByRole("cell", { name: "Related List: Notes" })).toBeTruthy();
});

it("keeps two buttons beside each other and the rest in a menu", async () => {
  const user = userEvent.setup();
  const press = vi.fn();
  const buttons = ["1", "2", "3"].map((id) => offered(id));
  render(<ButtonRow buttons={buttons} onPress={press} />);
  expect(screen.queryByText("Button 3")).toBeNull();
  await user.click(screen.getByRole("button", { name: "More buttons" }));
  await user.click(await screen.findByRole("menuitem", { name: "Button 3" }));
  expect(press).toHaveBeenCalledWith(buttons[2]);
});

it("opens the component of a pressed button in a window", async () => {
  const opens = offered("1", { place: "details", componentId: "c1", opensTab: false });
  vi.mocked(api.fetchButtons).mockResolvedValue([opens]);
  vi.mocked(openComponent).mockResolvedValue({
    name: "Orders",
    definition: emptyComponent(),
    arguments: {},
  });
  function Placed() {
    const [buttons] = useCustomButtons("acme", "Leads");
    return (
      <ButtonRow
        buttons={buttons.at("details")}
        onPress={(pressed) => buttons.press(pressed, { recordIds: ["r1"] })}
      />
    );
  }
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ComponentWindow>
        <Placed />
      </ComponentWindow>
    </QueryClientProvider>,
  );
  await user.click(await screen.findByRole("button", { name: "Button 1" }));
  await screen.findByRole("dialog", { name: "Button 1" });
  expect(openComponent).toHaveBeenCalledWith("acme", {
    from: { kind: "button", module: "Leads", id: "1" },
    press: { recordIds: ["r1"] },
  });
  expect(api.fetchButtonAddress).not.toHaveBeenCalled();
});

it("gives rows and related lists their own buttons with the right record", async () => {
  const user = userEvent.setup();
  const all = [
    offered("1"),
    offered("2", { place: "related", relatedList: "notes" }),
    offered("3", { place: "related", relatedList: "emails" }),
  ];
  const placed: PlacedButtons = {
    at: (place, list) =>
      all.filter((b) => b.place === place && (list === undefined || b.relatedList === list)),
    press: vi.fn(),
  };
  const record = { id: "r1", fields: {} };
  render(
    <PlacedButtonsProvider value={placed}>
      <RowActionsMenu buttonsOnly label="Actions" record={record} recordHref="/r1" />
      <RelatedListCard
        definition={{
          id: "notes",
          title: "Notes",
          moduleKey: "M2",
          order: 0,
          targetId: "x",
          renderCard: () => <p>Own card</p>,
        }}
        context={{ orgSlug: "acme", module: "Leads", record, recordPath: () => "#" }}
      />
    </PlacedButtonsProvider>,
  );
  expect(screen.getByText("Own card")).toBeTruthy();
  expect(screen.queryByText("Button 3")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Button 2" }));
  expect(placed.press).toHaveBeenLastCalledWith(all[1], { recordIds: ["r1"] });
  await user.click(screen.getByRole("button", { name: "Actions" }));
  const menu = within(await screen.findByRole("menu"));
  expect(menu.getAllByRole("menuitem")).toHaveLength(1);
  await user.click(menu.getByRole("menuitem", { name: "Button 1" }));
  expect(placed.press).toHaveBeenLastCalledWith(all[0], { recordIds: ["r1"] });
});

it("asks the server for the address of what is on the screen", async () => {
  const user = userEvent.setup();
  vi.mocked(api.fetchButtons).mockResolvedValue([offered("1", { place: "create" })]);
  vi.mocked(api.fetchButtonAddress).mockResolvedValue("https://example.com");
  function Page() {
    const [buttons, dialog] = useCustomButtons("acme", "Leads");
    return (
      <ButtonRow
        buttons={buttons.at("create")}
        onPress={(b) => buttons.press(b, { recordId: null, form: { City: "Rize" } })}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  await user.click(await screen.findByRole("button", { name: "Button 1" }));
  expect(api.fetchButtonAddress).toHaveBeenCalledWith("acme", "Leads", "1", {
    recordId: null,
    form: { City: "Rize" },
  });
});

it("opens a web tab beside the page, and asks for another when it was deleted", async () => {
  const user = userEvent.setup();
  const tab: Partial<CustomButton> = {
    action: "webTab",
    url: "",
    place: "list",
    relatedList: null,
  };
  const { unmount } = form({ ...button, ...tab, webTabId: "gone" });
  const submit = () => screen.getByRole("button", { name: "Save" });
  expect(submit()).toHaveProperty("disabled", true);
  expect(screen.queryByLabelText("URL *")).toBeNull();
  await user.selectOptions(screen.getByRole("combobox"), "Intranet");
  await user.click(submit());
  expect(save.mock.calls[0]?.[1]).toMatchObject({ action: "webTab", webTabId: "w1" });
  unmount();

  const open = vi.spyOn(window, "open").mockReturnValue(null);
  vi.mocked(api.fetchButtons).mockResolvedValue([
    offered("1", { place: "create", action: "webTab", webTabId: "w1" }),
  ]);
  function Page() {
    const [buttons, dialog] = useCustomButtons("acme", "Leads");
    return (
      <ButtonRow
        buttons={buttons.at("create")}
        onPress={(b) => buttons.press(b, { recordId: null, form: {} })}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  await user.click(await screen.findByRole("button", { name: "Button 1" }));
  expect(open).toHaveBeenCalledWith("/crm/acme/tab/WebTabs/w1", "_blank", "noopener");
  expect(api.fetchButtonAddress).not.toHaveBeenCalled();
  open.mockRestore();
});

const list: Partial<CustomButton> = { url: "", place: "list", relatedList: null };
const mass: Partial<CustomButton> = { url: "", place: "mass", relatedList: null };

it("connects a function with what the place can give it", async () => {
  const user = userEvent.setup();
  form({ ...button, ...mass, action: "function" });
  const submit = screen.getByRole("button", { name: "Save" });
  expect(submit).toHaveProperty("disabled", true);
  await user.selectOptions(screen.getByLabelText("Function to run *"), "Count");
  const choices = (name: RegExp) =>
    [...(screen.getByLabelText(name) as HTMLSelectElement).options].map(({ text }) => text);
  // Several records fit into a list or a text, never into one record.
  expect(choices(/^Value of ids/)).toEqual([
    "Default value",
    "A fixed value",
    "Record Id",
    "Company",
  ]);
  expect(choices(/^Value of lead/)).toEqual(["Default value", "A fixed value"]);
  expect(screen.getByText(/It runs once for all selected records/)).toBeTruthy();
  await user.selectOptions(screen.getByLabelText(/^Value of ids/), "Record Id");
  await user.selectOptions(screen.getByLabelText(/^Value of city/), "A fixed value");
  await user.type(screen.getByRole("textbox", { name: "Value of city: A fixed value" }), "Van");
  // The utility menu has no records: only the fixed value is left.
  await user.click(screen.getByRole("radio", { name: "Utility Menu" }));
  expect(choices(/^Value of ids/)).toEqual(["Default value", "A fixed value"]);
  await user.click(submit);
  expect(save.mock.calls[0]?.[1]).toMatchObject({
    action: "function",
    functionId: "f1",
    functionArguments: [{ name: "city", from: { kind: "value", value: "Van" } }],
  });
});

it("leaves the function to administrators and names a target that is gone", () => {
  const stored: CustomButton = { ...button, ...list, action: "function", functionId: "f1" };
  const others = { ...data, functions: null };
  const show = (now: CustomButton | null) =>
    render(<ButtonForm orgSlug="acme" module="Leads" data={others} button={now} save={save} />);
  const { unmount } = show(null);
  expect(screen.getByRole("radio", { name: "Function" })).toHaveProperty("disabled", true);
  unmount();
  const kept = show(stored);
  expect(screen.queryByLabelText("Function to run *")).toBeNull();
  expect(screen.getByText(/It stays as it is/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", false);
  kept.unmount();
  render(
    <ButtonsScreen
      orgSlug="acme"
      module="Leads"
      data={data}
      buttons={[
        stored,
        { ...stored, id: "b2", functionId: "gone" },
        { ...stored, id: "b3", action: "kiosk", functionId: null, kioskId: "gone" },
      ]}
      remove={vi.fn()}
    />,
  );
  expect(screen.getByRole("cell", { name: "Function: Count" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: "Function: deleted function" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: /Kiosk: kiosk that is switched off/ })).toBeTruthy();
});

it("offers a kiosk with a module only where there is one record", async () => {
  const user = userEvent.setup();
  form({ ...button, ...list, action: "kiosk", kioskId: "k2" });
  const kiosks = () =>
    [...(screen.getByLabelText(/^Kiosk \*/) as HTMLSelectElement).options].map(({ text }) => text);
  expect(kiosks()).toEqual(["Select", "Visit"]);
  expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  await user.click(screen.getByRole("radio", { name: "Each Record" }));
  expect(kiosks()).toEqual(["Select", "Visit", "Check lead"]);
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(save.mock.calls[0]?.[1]).toMatchObject({ action: "kiosk", kioskId: "k2", place: "row" });
});

it("shows what a function gave back, why it stopped, and a refusal", async () => {
  const user = userEvent.setup();
  vi.mocked(api.fetchButtons).mockResolvedValue([
    offered("1", { place: "mass", action: "function" }),
  ]);
  function Page() {
    const [buttons, dialog] = useCustomButtons("acme", "Leads");
    return (
      <>
        <ButtonRow
          buttons={buttons.at("mass")}
          onPress={(b) => buttons.press(b, { recordIds: ["1", "2"] })}
        />
        {dialog}
      </>
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  const answer = async (outcome: ButtonOutcome | Error, text: string | RegExp) => {
    if (outcome instanceof Error) vi.mocked(api.startButton).mockRejectedValueOnce(outcome);
    else vi.mocked(api.startButton).mockResolvedValueOnce(outcome);
    await user.click(await screen.findByRole("button", { name: "Button 1" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Button 1" }));
    expect(await dialog.findByText(text)).toBeTruthy();
    await user.click(dialog.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };
  const result = { runId: "r", ok: true, reason: null, refusal: null, result: null };
  await answer({ result: { ...result, result: "2 leads" } }, "2 leads");
  await answer({ result: { ...result, result: { count: 2 } } }, /"count": 2/);
  await answer({ result }, "The function has run.");
  await answer({ result: { ...result, ok: false, reason: "time_limit" } }, /It took too long/);
  const refused = { ...result, ok: false, reason: "script_error" as const };
  await answer({ result: { ...refused, refusal: "The record is locked." } }, /record is locked/);
  await answer(new NotFoundError("The button is gone."), "The button is gone.");
  expect(api.startButton).toHaveBeenCalledWith(
    "acme",
    "Leads",
    "1",
    { recordIds: ["1", "2"] },
    undefined,
  );
});
