import { taskParentField } from "../automation/model";
import { criteriaProblem, finish, parse } from "../automation/validate";
import { fitsArgument } from "../functions/model";
import type { FieldDefinition, FieldValue } from "../records/contract";
import { isFileField } from "../records/files";
import { acceptsFieldValue } from "../records/fixture/validation";
import { foldCase } from "../text";
import { webAddress } from "../web-tabs/model";
import {
  type FieldsOf,
  fits,
  inputField,
  isKioskWritable,
  KIOSK_LIMITS,
  type KioskAction,
  type KioskDefinition,
  type KioskFunctionInfo,
  type KioskValue,
  kioskDefinitionSchema,
  kioskReferences,
  loopBody,
  outletsOf,
  recordSources,
  TEXTS,
  tokensIn,
} from "./model";

/** Codes the builder has a sentence for, by the place they are about (`elements.<id>.…`). */
type Problems = Record<string, string[]>;

const repeated = (items: readonly string[]) => new Set(items).size !== items.length;

/** Reads a definition; a draft may be unfinished, so only its form is checked. */
export function parseKiosk(input: unknown): KioskDefinition {
  const definition = parse(kioskDefinitionSchema, input);
  const problems: Problems = {};
  const ids = definition.elements.flatMap((element) => [
    element.id,
    ...(element.kind === "screen" ? element.items.map((item) => item.id) : []),
  ]);
  if (repeated(ids)) problems.elements = ["invalid"];
  for (const element of definition.elements) {
    if (repeated(outletsOf(element).map((outlet) => outlet.id)))
      problems[`elements.${element.id}`] = ["invalid"];
    if (
      element.kind === "screen" &&
      element.items.filter(({ kind }) => kind === "input").length > KIOSK_LIMITS.inputs
    )
      problems[`elements.${element.id}.items`] = ["inputs"];
    if (
      element.kind === "action" &&
      element.action.kind === "function" &&
      repeated(element.action.arguments.map(({ name }) => name))
    )
      problems[`elements.${element.id}`] = ["repeated"];
  }
  finish(problems);
  return definition;
}

export interface PublishCheckOptions {
  /** Allowed functions of the organization, by id. */
  functions?: ReadonlyMap<string, KioskFunctionInfo>;
}

/** Everything that would stop a run in the middle, or keep it going for ever. */
export function assertKioskPublishable(
  definition: KioskDefinition,
  module: string | null,
  fieldsOf: FieldsOf,
  options: PublishCheckOptions = {},
): void {
  const problems: Problems = {};
  const add = (path: string, code: string | null | undefined | false) => {
    if (code) problems[path] ??= [code];
  };
  const elements = new Map(definition.elements.map((element) => [element.id, element]));
  if (!definition.start || !elements.has(definition.start)) add("start", "start");
  const references = new Map(
    kioskReferences(definition, module, fieldsOf).map((field) => [field.apiName, field]),
  );
  const sources = new Map(recordSources(definition, module).map((source) => [source.ref, source]));
  const byName = (name: string) =>
    new Map(fieldsOf(name).map((field) => [field.apiName, field] as const));

  const text = (path: string, value: string, allowFiles = true) =>
    add(
      path,
      tokensIn(value).some((token) => {
        const found = references.get(token);
        return !found || (!allowFiles && isFileField(found));
      }) && "reference",
    );
  const valueProblem = (value: KioskValue, field: FieldDefinition): string | null => {
    if (value.kind === "ref") {
      const from = references.get(value.ref);
      return !from ? "reference" : fits(from, field) ? null : "type";
    }
    if (value.kind === "days")
      return field.dataType === "date" || field.dataType === "datetime" ? null : "type";
    const fixed = value.value as FieldValue;
    if (fixed === null || fixed === "") return field.required ? "required" : null;
    if (isFileField(field)) return "type";
    if (typeof fixed === "string" && TEXTS.has(field.dataType) && tokensIn(fixed).length)
      return tokensIn(fixed).every((token) => references.has(token)) ? null : "reference";
    if (!acceptsFieldValue(field, fixed)) return "value";
    const choices = field.picklist?.map(({ storedValue }) => storedValue);
    return choices && [fixed].flat().some((item) => !choices.includes(item as string))
      ? "value"
      : null;
  };
  const ownerProblem = (to: KioskValue): string | null | false =>
    to.kind === "ref"
      ? references.get(to.ref)?.dataType !== "ownerlookup" && "reference"
      : (to.kind !== "fixed" || typeof to.value !== "string" || !to.value) && "owner";
  const target = (path: string, ref: string, one = false) => {
    const source = sources.get(ref);
    add(path, !source ? "record" : one && source.many && "one_record");
    return source;
  };
  const setFields = (
    path: string,
    set: Extract<KioskAction, { kind: "update" | "create" | "form" }>["fields"],
    name: string,
  ) => {
    const known = byName(name);
    if (repeated(set.map(({ field }) => field))) add(path, "repeated");
    for (const { field, value } of set) {
      const to = known.get(field);
      add(`${path}.${field}`, !to || !isKioskWritable(to) ? "field" : valueProblem(value, to));
    }
  };
  const action = (path: string, item: KioskAction) => {
    switch (item.kind) {
      case "update": {
        const source = target(path, item.target);
        add(path, !item.fields.length && "fields");
        if (source) setFields(path, item.fields, source.module);
        return;
      }
      case "owner":
        target(path, item.target);
        add(path, ownerProblem(item.to));
        return;
      case "add_tags":
      case "remove_tags":
        target(path, item.target);
        add(path, !item.tags.length && "required");
        return;
      case "note":
        target(path, item.target);
        add(path, !item.text && "required");
        text(path, item.text);
        text(path, item.title);
        return;
      case "create": {
        setFields(path, item.fields, item.module);
        const given = new Set(item.fields.map(({ field }) => field));
        const missing = fieldsOf(item.module).filter(
          (field) =>
            field.required &&
            isKioskWritable(field) &&
            field.dataType !== "ownerlookup" &&
            field.defaultValue === undefined &&
            !given.has(field.apiName),
        );
        add(path, missing.length > 0 && "required_fields");
        if (item.parent) {
          const parent = target(path, item.parent, true);
          add(path, parent && !taskParentField(parent.module) && "parent");
        }
        return;
      }
      case "form":
        setFields(path, item.fields, item.module);
        return;
      case "webhook":
        add(path, !webAddress(item.url) && "link");
        add(path, item.values.some((ref) => !references.has(ref)) && "reference");
        return;
      case "function": {
        if (!item.functionId) {
          add(path, "function");
          return;
        }
        if (repeated(item.arguments.map(({ name }) => name))) add(path, "repeated");
        const fn = options.functions?.get(item.functionId);
        if (options.functions && (!fn || fn.enabled === false)) {
          add(path, "function_gone");
          return;
        }
        for (const { name, from } of item.arguments) {
          const atArg = `${path}.${name}`;
          const def = fn?.arguments.find((candidate) => candidate.name === name);
          if (fn && !def) {
            add(atArg, "function_args");
            continue;
          }
          if (from.kind === "value") {
            if (def && !fitsArgument(def.type, from.value)) add(atArg, "type");
          } else if (from.kind === "ref") {
            const ref = references.get(from.ref);
            add(atArg, !ref ? "reference" : isFileField(ref) && "type");
          } else {
            if (def && def.type !== "record") add(atArg, "type");
            else target(atArg, from.target, true);
          }
        }
        return;
      }
      case "convert": {
        const source = target(path, item.target, true);
        if (source && source.module !== "Leads") add(path, "leads_only");
        if (item.owner) add(`${path}.owner`, ownerProblem(item.owner));
        if (item.deal) {
          const deals = byName("Deals");
          const checkDeal = (
            name: "Deal_Name" | "Closing_Date" | "Stage" | "Pipeline",
            req: boolean,
          ) => {
            const value = item.deal?.fields[name];
            if (!value) {
              if (req) add(`${path}.${name}`, "required");
              return;
            }
            const field = deals.get(name);
            add(
              `${path}.${name}`,
              !field ? "field" : valueProblem(value, req ? { ...field, required: true } : field),
            );
          };
          checkDeal("Deal_Name", true);
          checkDeal("Closing_Date", true);
          checkDeal("Stage", true);
          if (item.deal.fields.Pipeline) checkDeal("Pipeline", false);
        }
        return;
      }
      case "open_record":
        target(path, item.target, true);
        return;
      case "open_link":
        text(path, item.url);
        text(path, item.label);
        add(path, !item.label && "required");
        add(path, !/^https?:\/\/[^/$?#]+/i.test(item.url) && "link");
    }
  };

  const names = definition.elements.map(({ name }) => foldCase(name));
  definition.elements.forEach((element, index) => {
    const at = `elements.${element.id}`;
    if (names.indexOf(names[index] as string) !== index) add(`${at}.name`, "name_repeated");
    if (!element.name) add(`${at}.name`, "required");
    for (const outlet of outletsOf(element))
      if (outlet.to && !elements.has(outlet.to)) add(at, "target");
    if (element.kind === "screen") {
      if (!element.buttons.length) add(at, "buttons");
      if (element.buttons.some(({ label }) => !label)) add(at, "button_label");
      for (const item of element.items) {
        const path = `${at}.${item.id}`;
        if ("label" in item) add(path, !item.label && "required");
        if (item.kind === "text") {
          add(path, !item.text && "required");
          text(path, item.text);
        }
        if (item.kind === "input") {
          const choice = item.type === "picklist" || item.type === "multiselectpicklist";
          if (choice && !item.options.length) add(path, "options");
          if (choice && repeated(item.options)) add(path, "repeated");
          if (item.type === "file" && item.bind) {
            const bound = byName(item.bind.module).get(item.bind.field);
            if (!bound || !isFileField(bound)) add(path, "field");
          }
          const field = inputField(item, `input.${item.id}`, fieldsOf);
          if (item.value) add(path, valueProblem(item.value, field));
          // Nobody could give the value, and the screen could never be left.
          if (item.readOnly && item.required && !item.value) add(path, "read_only_required");
        }
        if (item.kind === "details") {
          const source = target(path, item.of, true);
          add(path, !item.fields.length && "fields");
          const known = source && byName(source.module);
          if (known && item.fields.some((name) => !known.has(name))) add(path, "field");
        }
        if (item.kind === "records") {
          const known = byName(item.module);
          add(path, !item.columns.length && "fields");
          if (item.columns.some((name) => !known.has(name))) add(path, "field");
          if (item.criteria) {
            add(path, criteriaProblem(item.criteria as never, known));
            for (const row of item.criteria.rows)
              if (typeof row.value === "string") text(path, row.value, false);
          }
        }
      }
    }
    if (element.kind === "decision") {
      if (!element.branches.length) add(at, "branches");
      for (const branch of element.branches) {
        const path = `${at}.${branch.id}`;
        add(path, !branch.label && "required");
        if (!branch.criteria) add(path, "criteria");
        else {
          if (branch.criteria.rows.some(({ field }) => !references.has(field)))
            add(path, "reference");
          add(path, criteriaProblem(branch.criteria as never, references));
        }
      }
    }
    if (element.kind === "action") action(at, element.action);
    if (element.kind === "loop") {
      const { times } = element;
      if (!element.body) add(at, "loop_empty");
      if (times.kind === "records" && !sources.has(`records.${times.item}`)) add(at, "list");
      if (times.kind === "value" && references.get(times.ref)?.dataType !== "integer")
        add(at, "number");
    }
  });
  endings(definition, add);
  finish(problems);
}

/**
 * Every way back leads through the round of a loop, and a run has a limited number of rounds, so
 * a run always ends.
 */
function endings(definition: KioskDefinition, add: (path: string, code: string) => void): void {
  const elements = new Map(definition.elements.map((element) => [element.id, element]));
  const done = new Set<string>();
  const open = new Set<string>();
  const visit = (at: string) => {
    const element = elements.get(at);
    if (!element || done.has(at)) return;
    open.add(at);
    for (const outlet of outletsOf(element)) {
      if (!outlet.to || (element.kind === "loop" && outlet.id === "body")) continue;
      if (open.has(outlet.to)) add(`elements.${at}`, "endless");
      else visit(outlet.to);
    }
    open.delete(at);
    done.add(at);
  };
  for (const { id } of definition.elements) visit(id);
  const bodies = new Map(
    definition.elements.flatMap((element) =>
      element.kind === "loop" ? [[element.id, loopBody(definition, element)] as const] : [],
    ),
  );
  for (const [id, body] of bodies) {
    // A round that never comes back would run once, whatever the loop says.
    if (!body.size) add(`elements.${id}`, "loop_open");
    const around = [...bodies].filter(([other, inside]) => other !== id && inside.has(id));
    if (around.length >= KIOSK_LIMITS.nesting || around.some(([other]) => body.has(other)))
      add(`elements.${id}`, "nesting");
  }
}
