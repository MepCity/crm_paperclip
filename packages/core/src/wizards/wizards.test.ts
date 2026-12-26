import { describe, expect, it } from "vitest";
import { ValidationError } from "../errors";
import { parseWizard, wizardProblems } from "./check";
import { buttonState, type WizardReader, wayTo, wizardState } from "./flow";
import {
  newButton,
  newId,
  newScreen,
  newSection,
  type WizardDefinition,
  type WizardRule,
  type WizardScreen,
  wizardFromSections,
  wizardPath,
  wizardSegments,
} from "./model";
import { testForm, testInput, testWizard } from "./testing";

const problems = (definition: WizardDefinition, form = testForm) =>
  wizardProblems("Leads", testForm.layoutId, definition, form);
const at = (definition: WizardDefinition, index: number) =>
  definition.screens[index] as WizardScreen;
const when = (field: string, value: string) => ({
  rows: [{ field, comparator: "equal" as const, value }],
  pattern: "1",
});
const rule = (rest: Partial<WizardRule>): WizardRule => ({
  id: newId(),
  on: "create_or_edit",
  criteria: when("Lead_Source", "Web"),
  showFields: [],
  showSections: [],
  showTexts: [],
  requireFields: [],
  setValues: [],
  lockFields: [],
  lockExcept: [],
  ...rest,
});
const reader = (rest: Partial<WizardReader> = {}): WizardReader => ({
  mode: "create",
  profileId: "sales",
  runtime: { userId: "u", now: new Date("2026-01-01T00:00:00Z") },
  fields: new Map(testForm.fields.map((field) => [field.apiName, field])),
  companions: testForm.companions,
  base: {},
  ...rest,
});

describe("a wizard's checks", () => {
  it("accepts screens that lead to a save button", () => {
    expect(problems(testWizard())).toEqual({});
    expect(parseWizard(testInput()).name).toBe("New lead");
  });
  it("refuses an empty wizard and a home that is gone", () => {
    expect(problems({ home: "", screens: [] })).toEqual({ screens: ["empty"] });
    expect(problems({ ...testWizard(), home: "gone" })).toMatchObject({ home: ["home"] });
  });
  it("refuses a loop", () => {
    const definition = testWizard();
    at(definition, 2).buttons = [newButton("Again", { link: at(definition, 0).id })];
    expect(problems(definition)).toMatchObject({ "screens.2": ["loop"], save: ["no_save"] });
  });
  it("names a screen that nothing leads to, and one that is empty", () => {
    const definition = testWizard();
    definition.screens.push(newScreen("Lost", { x: 0, y: 0 }));
    expect(problems(definition)).toEqual({ "screens.3": ["orphan"] });
    definition.screens.pop();
    at(definition, 2).sections = [];
    expect(problems(definition)).toEqual({ "screens.2": ["no_items"] });
  });
  it("names a repeated field where it comes the second time", () => {
    const definition = testWizard();
    at(definition, 2).sections.push(newSection("Again", ["City"]));
    expect(problems(definition)).toEqual({ "screens.2.sections.1.items.0": ["repeated"] });
  });
  it("names a missing mandatory field, and one behind an early save", () => {
    const definition = testWizard();
    at(definition, 1).sections[0]?.items.shift();
    expect(problems(definition)).toEqual({ "screens.2.mandatory": ["mandatory_missing:Company"] });
    const early = testWizard();
    at(early, 0).buttons.push(newButton("Save now", { save: true }));
    expect(problems(early)).toEqual({ "screens.0.mandatory": ["mandatory_later:Company"] });
  });
  it("wants one target for every button and one link for every screen", () => {
    const definition = testWizard();
    const { id } = at(definition, 2);
    at(definition, 0).buttons.push(newButton("Nowhere"));
    at(definition, 1).buttons.push(newButton("Second", { link: id }));
    at(definition, 2).buttons.push(newButton("Both", { link: id, save: true }));
    expect(problems(definition)).toEqual({
      "screens.0.buttons.1": ["no_target"],
      "screens.1.buttons.1": ["second_link"],
      "screens.2": ["loop"],
      "screens.2.buttons.1": ["link_and_save"],
    });
  });
  it("tells a dead end apart from a missing save button", () => {
    const definition = testWizard();
    at(definition, 1).buttons.push(newButton("Save", { save: true }));
    at(definition, 2).buttons = [];
    expect(problems(definition)).toEqual({ "screens.2": ["dead_end"] });
  });
  it("names a field that the module no longer has", () => {
    const form = {
      ...testForm,
      fields: testForm.fields.filter(({ apiName }) => apiName !== "City"),
      placeable: testForm.placeable.filter((name) => name !== "City"),
    };
    expect(problems(testWizard(), form)).toEqual({
      "screens.1.sections.0.items.1": ["field_gone"],
    });
  });
  it("lets rules only act on their own screen, on what is known by then", () => {
    const definition = testWizard();
    at(definition, 0).rules = [rule({ requireFields: ["First_Name"] })];
    at(definition, 1).rules = [
      rule({ showFields: ["Company"] }),
      rule({ showFields: ["Lead_Source"] }),
      rule({ requireFields: ["Description"] }),
      rule({}),
    ];
    expect(problems(definition)).toEqual({
      "screens.0.rules.0.criteria": ["later_field"],
      "screens.1.rules.0": ["hides_mandatory:Company"],
      "screens.1.rules.1": ["hides_itself"],
      "screens.1.rules.2": ["not_on_screen"],
      "screens.1.rules.3": ["no_effect"],
    });
  });
  it("keeps actions to save buttons and wants a condition to hide one", () => {
    const definition = testWizard();
    const webhook = { kind: "webhook", url: "", method: "POST", fields: [] } as never;
    at(definition, 0).buttons[0]?.actions.push(webhook);
    const save = at(definition, 2).buttons[0];
    if (save) save.visibility.mode = "hide";
    expect(problems(definition)).toMatchObject({
      "screens.0.buttons.0": ["actions_need_save"],
      "screens.2.buttons.0.visibility": ["criteria"],
    });
  });
  it("takes a linked record and the current user as the value of a condition", () => {
    const definition = testWizard();
    at(definition, 0).rules = [
      rule({
        criteria: {
          rows: [
            { field: "Partners", comparator: "equal", value: { module: "Accounts", id: "1" } },
            { field: "Owner", comparator: "equal", value: { token: "CURRENTUSER" } },
          ],
          pattern: "1 and 2",
        },
      }),
    ];
    expect(parseWizard(testInput(definition)).definition).toEqual(definition);
  });
  it("answers a wrong shape with places, not with a crash", () => {
    const wrong = { ...testInput(), name: " ", module: "Tasks" };
    expect(() => parseWizard(wrong)).toThrow(ValidationError);
    expect(() => parseWizard(null)).toThrow(ValidationError);
    const many = testWizard();
    at(many, 0).buttons = Array.from({ length: 11 }, () => newButton("B", { save: true }));
    try {
      parseWizard(testInput(many));
      expect.unreachable();
    } catch (error) {
      expect((error as ValidationError).fieldErrors).toEqual({ "screens.0.buttons": ["limit"] });
    }
  });
});

describe("a generated wizard", () => {
  it("makes a screen of every section that has fields, joined in a row", () => {
    const definition = wizardFromSections(
      [
        { title: "Person", fields: ["Last_Name", "Company"] },
        { title: "Empty", fields: [] },
        { title: "", fields: ["City"] },
      ],
      { next: "Next", save: "Save", screen: (number) => `Screen ${number}` },
    );
    expect(definition.screens.map(({ name }) => name)).toEqual(["Person", "Screen 2"]);
    expect(wizardPath(definition)).toHaveLength(2);
    expect(problems(definition)).toEqual({});
  });
  it("joins neighbours with one heading to one step", () => {
    const definition = testWizard();
    at(definition, 1).segment = "Name";
    expect(wizardSegments(definition).map(({ title, screens }) => [title, screens.length])).toEqual(
      [
        ["Name", 2],
        ["Notes", 1],
      ],
    );
  });
});

describe("a wizard's rules", () => {
  const state = (
    rules: WizardRule[],
    typed: Record<string, string>,
    rest?: Partial<WizardReader>,
  ) => {
    const definition = testWizard();
    at(definition, 1).rules = rules;
    return wizardState(definition.screens, typed, reader(rest));
  };
  it("shows a field only while a rule that names it is met, and forgets what is hidden", () => {
    const rules = [rule({ showFields: ["City"], requireFields: ["City"] })];
    const off = state(rules, { City: "Bursa", Lead_Source: "Call" });
    expect(off.hidden).toEqual(new Set(["City"]));
    expect(off.values.City).toBeNull();
    expect(off.required.size).toBe(0);
    const on = state(rules, { City: "Bursa", Lead_Source: "Web" });
    expect(on.hidden.size).toBe(0);
    expect(on.required).toEqual(new Set(["City"]));
    // An edited record keeps what is stored.
    expect(state(rules, { City: "x" }, { mode: "edit", base: { City: "Izmir" } }).values.City).toBe(
      "Izmir",
    );
  });
  it("sets values over typed ones, and lets one rule start another", () => {
    const result = state(
      [
        rule({ criteria: when("City", "Bursa"), requireFields: ["Company"] }),
        rule({ setValues: [{ field: "City", value: "Bursa" }] }),
      ],
      { City: "Ankara", Lead_Source: "Web" },
    );
    expect(result.values.City).toBe("Bursa");
    expect(result.required).toEqual(new Set(["Company"]));
  });
  it("locks for everybody but the named profiles, and counts for its mode only", () => {
    const rules = [rule({ lockFields: ["City"], lockExcept: ["boss"], on: "create" })];
    expect(state(rules, { Lead_Source: "Web" }).locked).toEqual(new Set(["City"]));
    expect(state(rules, { Lead_Source: "Web" }, { profileId: "boss" }).locked.size).toBe(0);
    expect(state(rules, { Lead_Source: "Web" }, { mode: "edit" }).locked.size).toBe(0);
  });
  it("is not met through a field that the person does not see", () => {
    const fields = new Map(reader().fields);
    fields.delete("Lead_Source");
    expect(
      state([rule({ lockFields: ["City"] })], { Lead_Source: "Web" }, { fields }).locked.size,
    ).toBe(0);
  });
  it("ends when two rules keep contradicting each other", () => {
    const flip = (from: string, to: string) =>
      rule({ criteria: when("City", from), setValues: [{ field: "City", value: to }] });
    expect(["a", "b"]).toContain(
      state([flip("a", "b"), flip("b", "a")], { City: "a" }).values.City,
    );
  });
});

it("shows, hides and disables buttons", () => {
  const button = (visibility: Partial<Parameters<typeof buttonState>[0]["visibility"]>) =>
    buttonState(
      { visibility: { profiles: [], mode: "show", criteria: null, ...visibility } },
      { City: "Bursa" },
      reader(),
    );
  expect(button({})).toBe("shown");
  expect(button({ profiles: ["boss"] })).toBe("hidden");
  expect(button({ mode: "hide", criteria: when("City", "Bursa") })).toBe("hidden");
  expect(button({ mode: "disable", criteria: when("City", "Bursa") })).toBe("disabled");
  expect(button({ mode: "disable", criteria: when("City", "Ankara") })).toBe("shown");
});

it("finds the way to a save button, never past it or to a linking one", () => {
  const definition = testWizard();
  const early = newButton("Save now", { save: true });
  at(definition, 1).buttons.push(early);
  expect(wayTo(definition, early.id)?.screens.map(({ name }) => name)).toEqual(["Name", "Company"]);
  expect(wayTo(definition, at(definition, 0).buttons[0]?.id ?? "")).toBeUndefined();
  expect(wayTo(definition, "gone")).toBeUndefined();
});

describe("embedded wizard tools", () => {
  const query = () => ({ kind: "query" as const, id: newId(), queryId: newId(), parameters: {} });
  const widget = () => ({ kind: "widget" as const, id: newId(), widgetId: newId() });

  it("allows one of each element per screen and three queries across the wizard", () => {
    const definition = testWizard();
    for (const screen of definition.screens) screen.sections[0]?.items.push(query(), widget());
    expect(problems(definition)).toEqual({});
    at(definition, 0).sections[0]?.items.push(widget());
    expect(problems(definition)).toMatchObject({ "screens.0": ["widget_limit"] });
    at(definition, 0).sections[0]?.items.pop();
    at(definition, 0).sections[0]?.items.push(query());
    expect(problems(definition)).toMatchObject({
      screens: ["wizard_queries_limit"],
      "screens.0": ["query_limit"],
    });
  });

  it("checks parameter scope and keeps custom functions off navigation buttons", () => {
    const definition = testWizard();
    at(definition, 0).sections[0]?.items.push({
      ...query(),
      parameters: { city: { kind: "field", field: "City" } },
    });
    const call = { functionId: newId(), functionArguments: [] };
    at(definition, 0).buttons.push(newButton("Lookup", { functionCall: call }));
    expect(Object.values(problems(definition))).toEqual([["binding_field"]]);
    at(definition, 0).sections[0]?.items.pop();
    const link = at(definition, 0).buttons[0];
    if (!link) throw new Error("Missing navigation button");
    link.functionCall = call;
    link.customActions = [call];
    expect(problems(definition)).toMatchObject({ "screens.0.buttons.0": ["custom_target"] });
    delete link.functionCall;
    expect(problems(definition)).toMatchObject({ "screens.0.buttons.0": ["actions_need_save"] });
  });

  it("keeps a widget hidden until a condition allows it", () => {
    const screen = at(testWizard(), 0);
    const element = widget();
    screen.sections[0]?.items.push(element);
    screen.rules.push(
      rule({
        criteria: when("Last_Name", "Match"),
        showWidgets: [element.id],
      }),
    );
    expect(
      wizardState([screen], { Last_Name: "Other" }, reader()).hiddenWidgets.has(element.id),
    ).toBe(true);
    expect(wizardState([screen], { Last_Name: "Match" }, reader()).hiddenWidgets.size).toBe(0);
  });
});
