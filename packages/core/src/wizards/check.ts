import type { RuleCriteria } from "../automation/pattern";
import { actionProblem, criteriaProblem } from "../automation/validate";
import { ValidationError } from "../errors";
import type { FieldDefinition } from "../records/contract";
import { wayFields, wayTo } from "./flow";
import {
  isWizardModule,
  nextScreen,
  screenFields,
  screenItems,
  WIZARD_ACTIONS,
  WIZARD_LIMITS,
  type WizardDefinition,
  type WizardInput,
  type WizardScreen,
  wizardInputSchema,
  wizardPath,
} from "./model";

/** What the form of a module can ask, as the person who asks sees it. */
export interface WizardForm {
  layoutId: string;
  fields: readonly FieldDefinition[];
  /** Fields of the layout that a screen can hold. */
  placeable: readonly string[];
  /** Fields the form writes together with one that is placed, like the parts of an address. */
  companions: Readonly<Record<string, readonly string[]>>;
  /** Fields without which no record is stored. */
  mandatory: readonly string[];
}

/** Codes by place; `code:Field` names the field the sentence is about. */
type Problems = Record<string, string[]>;

/** Reads what the builder sends; only its shape is checked. */
export function parseWizard(input: unknown): WizardInput {
  const result = wizardInputSchema.safeParse(input);
  if (result.success) return result.data;
  const problems: Problems = {};
  for (const issue of result.error.issues) {
    const path = issue.path.join(".").replace(/^definition\./, "") || "wizard";
    problems[path] ??= [
      issue.code === "too_big" && issue.origin === "array"
        ? "limit"
        : ["name", "text"].includes(String(issue.path.at(-1)))
          ? "required"
          : "invalid",
    ];
  }
  throw new ValidationError(problems);
}

const repeated = (items: readonly string[]) => new Set(items).size !== items.length;

/** Everything that would leave a person stuck in the wizard, or ask for what the module lacks. */
export function wizardProblems(
  module: string,
  layoutId: string,
  definition: WizardDefinition,
  form: WizardForm,
): Problems {
  const problems: Problems = {};
  const add = (path: string, problem: string | null) => {
    if (problem) problems[path] ??= [problem];
  };
  if (!isWizardModule(module)) add("module", "invalid");
  if (layoutId !== form.layoutId) add("layoutId", "layout_gone");
  const { screens } = definition;
  if (!screens.length) {
    add("screens", "empty");
    return problems;
  }
  const fields = new Map(form.fields.map((field) => [field.apiName, field]));
  const placeable = new Set(form.placeable);
  const path = wizardPath(definition);
  const everyId = screens.flatMap((screen) => [
    screen.id,
    ...screen.sections.flatMap(({ id, items }) => [id, ...items.map((item) => item.id)]),
    ...screen.buttons.map(({ id }) => id),
    ...screen.rules.map(({ id }) => id),
  ]);
  if (
    screens.flatMap(screenItems).filter(({ kind }) => kind === "query").length >
    WIZARD_LIMITS.queries
  )
    add("screens", "wizard_queries_limit");
  if (repeated(everyId)) add("screens", "invalid");
  if (!path.length) add("home", "home");

  const end = path.at(-1);
  if (end) {
    const back = nextScreen(definition, end);
    // The walk only stops at a screen that leads on when it has been there before.
    if (back) add(`screens.${screens.indexOf(end)}`, "loop");
  }
  const asked = new Set<string>();
  const known = new Set<string>();
  const onPath = new Set(path);
  const placedAnywhere = new Set(screens.flatMap(screenFields));
  const later = new Map<WizardScreen, Set<string>>();
  for (const screen of path) {
    for (const name of wayFields([screen], form.companions)) known.add(name);
    later.set(
      screen,
      new Set([...wayFields(screens, form.companions)].filter((name) => !known.has(name))),
    );
  }

  const checkCriteria = (at: string, screen: WizardScreen, criteria: RuleCriteria) => {
    add(at, criteriaProblem(criteria, fields));
    const masked = criteria.rows.find((row) => fields.get(row.field)?.masked);
    if (masked) add(at, `masked:${masked.field}`);
    const ahead = later.get(screen);
    if (criteria.rows.some((row) => ahead?.has(row.field))) add(at, "later_field");
  };
  const checkScreen = (screen: WizardScreen) => {
    const at = `screens.${screens.indexOf(screen)}`;
    if (!onPath.has(screen)) add(at, "orphan");
    const items = screenItems(screen);
    if (!items.length) add(at, "no_items");
    if (items.filter(({ kind }) => kind === "text").length > WIZARD_LIMITS.texts)
      add(at, "texts_limit");
    for (const kind of ["widget", "query"] as const)
      if (items.filter((item) => item.kind === kind).length > 1) add(at, `${kind}_limit`);
    const available = wayFields(path.slice(0, path.indexOf(screen) + 1), form.companions);
    const bindingAllowed = (name: string) => available.has(name) && !fields.get(name)?.masked;
    screen.sections.forEach((section, index) => {
      section.items.forEach((item, position) => {
        const place = `${at}.sections.${index}.items.${position}`;
        if (
          item.kind === "query" &&
          Object.values(item.parameters).some(
            (binding) => binding.kind === "field" && !bindingAllowed(binding.field),
          )
        )
          add(place, "binding_field");
        if (item.kind !== "field") return;
        if (!fields.has(item.field) || !placeable.has(item.field)) add(place, "field_gone");
        else if (asked.has(item.field)) add(place, "repeated");
        asked.add(item.field);
      });
    });
    let links = 0;
    screen.buttons.forEach((button, index) => {
      const place = `${at}.buttons.${index}`;
      if (button.functionCall) {
        if (button.link || button.save) add(place, "custom_target");
        if (!button.functionCall.functionId) add(place, "function_required");
      } else if (button.link && button.save) add(place, "link_and_save");
      else if (!button.link && !button.save) add(place, "no_target");
      else if (button.link) {
        links++;
        if (links > 1) add(place, "second_link");
        else if (!screens.some(({ id }) => id === button.link)) add(place, "target_gone");
        else if (button.link === screen.id) add(place, "loop");
      }
      const customActions = button.customActions ?? [];
      if ((button.actions.length || customActions.length) && !button.save)
        add(place, "actions_need_save");
      if (button.actions.length + customActions.length > WIZARD_LIMITS.functions)
        add(place, "limit");
      for (const call of [
        ...customActions,
        ...(button.functionCall ? [button.functionCall] : []),
      ]) {
        if (!call.functionId) add(place, "function_required");
        if (
          call.functionArguments.some(
            ({ from }) =>
              from.kind === "field" && from.field !== "id" && !bindingAllowed(from.field),
          )
        )
          add(place, "binding_field");
      }
      button.actions.forEach((action, position) => {
        const known = (WIZARD_ACTIONS as readonly string[]).includes(action.kind);
        add(`${place}.actions.${position}`, known ? actionProblem(action, fields) : "invalid");
      });
      const { mode, criteria } = button.visibility;
      if (mode !== "show" && !criteria) add(`${place}.visibility`, "criteria");
      else if (mode !== "show" && criteria)
        checkCriteria(`${place}.visibility`, screen, criteria as RuleCriteria);
    });
    checkRules(screen, at);
  };
  const checkRules = (screen: WizardScreen, at: string) => {
    const here = new Set(screenFields(screen));
    const sections = new Map(screen.sections.map((section) => [section.id, section]));
    const texts = new Set(
      screenItems(screen).flatMap((item) => (item.kind === "text" ? [item.id] : [])),
    );
    const widgets = new Set(
      screenItems(screen)
        .filter(({ kind }) => kind === "widget")
        .map(({ id }) => id),
    );
    const mandatory = new Set(form.mandatory);
    screen.rules.forEach((rule, index) => {
      const place = `${at}.rules.${index}`;
      checkCriteria(`${place}.criteria`, screen, rule.criteria as RuleCriteria);
      const named = [
        ...rule.showFields,
        ...rule.requireFields,
        ...rule.lockFields,
        ...rule.setValues.map(({ field }) => field),
      ];
      const targets =
        named.length +
        rule.showSections.length +
        rule.showTexts.length +
        (rule.showWidgets?.length ?? 0);
      if (!targets) add(place, "no_effect");
      if (
        named.some((name) => !here.has(name)) ||
        rule.showSections.some((id) => !sections.has(id)) ||
        rule.showTexts.some((id) => !texts.has(id)) ||
        rule.showWidgets?.some((id) => !widgets.has(id))
      )
        add(place, "not_on_screen");
      const hidable = [
        ...rule.showFields,
        ...rule.showSections.flatMap((id) =>
          (sections.get(id)?.items ?? []).flatMap((item) =>
            item.kind === "field" ? [item.field] : [],
          ),
        ),
      ];
      // A record cannot be stored without it, so it must not disappear.
      const needed = hidable.find((name) => mandatory.has(name));
      if (needed) add(place, `hides_mandatory:${needed}`);
      // The field would hide itself and never come back.
      if (rule.criteria.rows.some((row) => hidable.includes(row.field))) add(place, "hides_itself");
      rule.setValues.forEach(({ field, value }, position) => {
        add(
          `${place}.setValues.${position}`,
          actionProblem({ kind: "field_update", field, value }, fields),
        );
      });
    });
  };
  // In walking order, so that the second place of a field is the one that is named.
  for (const screen of [...path, ...screens.filter((screen) => !onPath.has(screen))])
    checkScreen(screen);

  const saves = path.flatMap((screen) =>
    screen.buttons.filter(({ save }) => save).map((button) => ({ screen, button })),
  );
  if (!saves.length) add("save", "no_save");
  // A person who walks to the last screen has to be able to finish there.
  else if (end && !end.buttons.some(({ save }) => save) && !nextScreen(definition, end))
    add(`screens.${screens.indexOf(end)}`, "dead_end");
  for (const { screen, button } of saves) {
    const way = wayTo(definition, button.id);
    if (!way) continue;
    const filled = wayFields(way.screens, form.companions);
    const missing = form.mandatory.filter((name) => !filled.has(name));
    if (missing.length)
      add(
        `screens.${screens.indexOf(screen)}.mandatory`,
        `${placedAnywhere.has(missing[0] ?? "") ? "mandatory_later" : "mandatory_missing"}:${missing[0]}`,
      );
  }
  return problems;
}

/** Refuses a wizard that nobody could finish. */
export function assertUsable(input: WizardInput, form: WizardForm): void {
  const problems = wizardProblems(input.module, input.layoutId, input.definition, form);
  if (Object.keys(problems).length) throw new ValidationError(problems);
}

/** Fields of a stored wizard that its module or layout no longer has. */
export const goneFields = (definition: WizardDefinition, form: WizardForm): string[] => {
  const placeable = new Set(form.placeable);
  return [...new Set(definition.screens.flatMap(screenFields))].filter(
    (name) => !placeable.has(name),
  );
};
