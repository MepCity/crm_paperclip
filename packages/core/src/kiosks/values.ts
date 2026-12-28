import { criteriaTree, taskParentField } from "../automation/model";
import type { RuleCriteria } from "../automation/pattern";
import { mergeFields } from "../automation/records";
import { ConflictError, errorText, isAppError, numberTooLarge, ValidationError } from "../errors";
import { losesNumericDigits, numberExceedsLimits, startOfZonedDay, zonedDay } from "../format";
import { coverValue, isClosed } from "../masking/model";
import type {
  Criteria,
  FieldDefinition,
  FieldValue,
  ModuleRecordReference,
  RecordData,
  RecordService,
} from "../records/contract";
import { matches } from "../records/fixture/query";
import type { OrgContext } from "../tenancy/types";
import {
  inputField,
  type KioskDefinition,
  type KioskInput,
  type KioskValue,
  plainField,
  recordSources,
  tokensIn,
} from "./model";

/** What a run knows so far. Records are kept by id and read again whenever they are needed. */
export interface KioskState {
  at: string | null;
  inputs: Readonly<Record<string, FieldValue>>;
  lists: Readonly<Record<string, { module: string; ids: readonly string[] }>>;
  created: Readonly<Record<string, { module: string; id: string }>>;
  /** Return values of function actions that waited for completion. */
  functions?: Readonly<Record<string, unknown>>;
  loops: readonly {
    id: string;
    round: number;
    total: number;
    /** The records of the rounds, when the loop follows a list. */
    records?: { module: string; ids: readonly string[] };
  }[];
  rounds: number;
  log: readonly KioskLogEntry[];
  links: readonly KioskLink[];
  failure: KioskFailure | null;
}
export type KioskLink =
  | { kind: "record"; module: string; id: string; label: string }
  | { kind: "link"; label: string; url: string };
export interface KioskLogEntry {
  element: string;
  action: string;
  /** `started` that stays means nobody knows whether it was done. */
  state: "started" | "done" | "skipped" | "failed";
  failure?: KioskFailure;
}
/** An error as it is stored; the web layer words it in the reader's language. */
export interface KioskFailure {
  code: string;
  message: string;
  key?: string;
  values?: Readonly<Record<string, string | number>>;
  /** The first field the error is about, with its reason. */
  field?: {
    name: string;
    module: string;
    label: string;
    message: string;
    key?: string;
    values?: Readonly<Record<string, string | number>>;
  };
}

export const newState = (start: string | null): KioskState => ({
  at: start,
  inputs: {},
  lists: {},
  created: {},
  functions: {},
  loops: [],
  rounds: 0,
  log: [],
  links: [],
  failure: null,
});

interface Current {
  module: string;
  id: string;
}
export interface Referred {
  field: FieldDefinition;
  value: FieldValue;
}

/**
 * Looks up references for one element of a run, with the rights of the person who runs it. A
 * record or a field that is gone, or that the person may not see, stops the element.
 */
export class KioskValues {
  private readonly records = new Map<string, Promise<RecordData>>();
  private readonly inputs: ReadonlyMap<string, KioskInput>;

  constructor(
    private readonly options: {
      ctx: OrgContext;
      definition: KioskDefinition;
      current: Current | null;
      state: KioskState;
      service: Pick<RecordService, "get" | "getModule">;
      people: () => Promise<ReadonlyMap<string, { name: string; email: string }>>;
      now: Date;
      element: string;
    },
  ) {
    this.inputs = new Map(
      options.definition.elements.flatMap((element) =>
        element.kind === "screen"
          ? element.items.flatMap((item) => (item.kind === "input" ? [[item.id, item]] : []))
          : [],
      ),
    );
  }

  get timeZone(): string {
    return this.options.ctx.timeZone ?? "UTC";
  }

  /** The records a target stands for; empty when nothing was chosen or created. */
  targets(ref: string): { module: string; ids: readonly string[] } | null {
    const { state, current } = this.options;
    if (ref === "current") return current && { module: current.module, ids: [current.id] };
    const [kind = "", id = ""] = ref.split(".");
    if (kind === "records") return state.lists[id] ?? null;
    if (kind === "created") {
      const record = state.created[id];
      return record ? { module: record.module, ids: [record.id] } : null;
    }
    const loop = kind === "loop" ? state.loops.find((item) => item.id === id) : undefined;
    const record = loop?.records?.ids[loop.round - 1];
    return loop?.records && record ? { module: loop.records.module, ids: [record] } : null;
  }

  async record(module: string, id: string): Promise<RecordData> {
    const key = `${module}:${id}`;
    let found = this.records.get(key);
    if (!found) {
      found = this.options.service.get(module, id).catch((error: unknown) => {
        if (isAppError(error) && error.code === "not_found")
          throw new ConflictError(
            errorText(
              "kioskRecordGone",
              `A record that "${this.options.element}" needs is gone, or you may not open it.`,
              { element: this.options.element },
            ),
          );
        throw error;
      });
      this.records.set(key, found);
    }
    return found;
  }

  async definitionOf(module: string, name: string): Promise<FieldDefinition> {
    const { fields } = await this.options.service.getModule(module);
    const field = fields.find(({ apiName }) => apiName === name);
    if (field) return field;
    throw new ConflictError(
      errorText(
        "kioskFieldGone",
        `"${this.options.element}" uses the field "${name}", which was deleted or is hidden from you.`,
        { element: this.options.element, field: name },
      ),
    );
  }

  async refer(ref: string): Promise<Referred> {
    const { state, ctx, definition, current } = this.options;
    const [kind = "", id = "", ...rest] = ref.split(".");
    const typed = (dataType: FieldDefinition["dataType"], value: FieldValue): Referred => ({
      field: plainField(ref, ref, dataType),
      value,
    });
    if (kind === "input") {
      const input = this.inputs.get(id);
      if (!input) return typed("text", null);
      if (input.type === "file" && input.bind) {
        const bound = await this.definitionOf(input.bind.module, input.bind.field);
        return {
          field: inputField(input, ref, () => [bound]),
          value: state.inputs[id] ?? null,
        };
      }
      return { field: inputField(input, ref), value: state.inputs[id] ?? null };
    }
    if (kind === "function") {
      const raw = state.functions?.[id];
      const value: FieldValue =
        raw === undefined || raw === null
          ? null
          : typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean"
            ? raw
            : (JSON.stringify(raw) as FieldValue);
      return typed("text", value);
    }
    if (kind === "user") {
      if (id === "id") return typed("ownerlookup", ctx.userId);
      const person = (await this.options.people()).get(ctx.userId);
      return typed(
        id === "email" ? "email" : "text",
        (id === "email" ? person?.email : person?.name) ?? null,
      );
    }
    if (kind === "organization") return typed("text", ctx.orgName);
    if (kind === "records" && rest[0] === "count")
      return typed("integer", state.lists[id]?.ids.length ?? 0);
    if (kind === "loop" && rest[0] === "round")
      return typed("integer", state.loops.find((loop) => loop.id === id)?.round ?? 0);
    const source = kind === "current" ? "current" : `${kind}.${id}`;
    const name = kind === "current" ? id : (rest[0] ?? "");
    const target = this.targets(source);
    const module =
      target?.module ??
      recordSources(definition, current?.module ?? null).find((item) => item.ref === source)
        ?.module;
    if (!module) return typed("text", null);
    const field = { ...(await this.definitionOf(module, name)), apiName: ref };
    const [recordId] = target?.ids ?? [];
    if (!recordId) return { field, value: null };
    return { field, value: (await this.record(module, recordId)).fields[name] ?? null };
  }

  /** A value to decide by or to store, which a mask cannot be. */
  private async known(ref: string): Promise<Referred> {
    const found = await this.refer(ref);
    if (!isClosed(found.field) || found.value === null) return found;
    throw new ConflictError(
      errorText(
        "kioskFieldMasked",
        `"${this.options.element}" needs the value of "${found.field.label}", which is masked for you.`,
        { element: this.options.element, field: found.field.label },
      ),
    );
  }

  /** The text with its references filled in, as people write the values. */
  async text(
    template: string,
    encode: (text: string) => string = (text) => text,
    /**
     * The text is stored in a field or compared, so it may hold no mask. Any other one carries the
     * mask also for people who may see the value.
     */
    stored = false,
  ): Promise<string> {
    const tokens = [...new Set(tokensIn(template))];
    if (!tokens.length) return template;
    const people = new Map(
      [...(await this.options.people())].map(([id, { name }]) => [id, name] as const),
    );
    const shown = new Map<string, string>();
    for (const token of tokens) {
      const { field, value } = await (stored ? this.known(token) : this.refer(token));
      shown.set(
        token,
        encode(
          mergeFields(
            `\${${token}}`,
            { [token]: stored ? value : coverValue(field, value) },
            this.timeZone,
            [field],
            people,
          ),
        ),
      );
    }
    return template.replace(/\$\{([\w.]+)\}/g, (_whole, token: string) => shown.get(token) ?? "");
  }

  /** The raw return value of a waited function, or the resolved value of any other reference. */
  async rawRefer(ref: string): Promise<unknown> {
    if (ref.startsWith("function.")) return this.options.state.functions?.[ref.slice(9)] ?? null;
    return (await this.known(ref)).value;
  }

  /** The value for a field, in the form the field keeps. */
  async value(source: KioskValue, to: FieldDefinition): Promise<FieldValue> {
    if (source.kind === "days") {
      const day = zonedDay(this.options.now, this.timeZone);
      const at = new Date(`${day}T00:00:00Z`);
      at.setUTCDate(at.getUTCDate() + source.days);
      if (to.dataType === "date") return at.toISOString().slice(0, 10);
      const moved = new Date(this.options.now.getTime() + source.days * 86_400_000);
      return `${moved.toISOString().slice(0, 19)}Z`;
    }
    if (source.kind === "fixed") {
      const fixed = source.value as FieldValue;
      return typeof fixed === "string" ? this.text(fixed, undefined, true) : fixed;
    }
    if (source.ref.startsWith("function.")) {
      const raw = this.options.state.functions?.[source.ref.slice(9)];
      if (raw === undefined || raw === null) return null;
      if (to.dataType === "boolean")
        return typeof raw === "boolean"
          ? raw
          : raw === "true"
            ? true
            : raw === "false"
              ? false
              : (raw as FieldValue);
      if (to.dataType === "integer" || to.dataType === "double" || to.dataType === "currency") {
        const number =
          typeof raw === "number"
            ? raw
            : typeof raw === "string" && raw.trim()
              ? Number(raw)
              : Number.NaN;
        const text = typeof raw === "string" ? raw.trim() : "";
        const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text);
        if (decimal && losesNumericDigits(text, number))
          throw new ValidationError({ [to.apiName]: [numberTooLarge()] });
        if (!Number.isFinite(number)) return raw as FieldValue;
        const integer = to.dataType === "integer";
        const stored = integer ? Math.round(number) : number;
        if (numberExceedsLimits(stored, { integer, maximumDigits: to.maxLength }))
          throw new ValidationError({ [to.apiName]: [numberTooLarge()] });
        return stored;
      }
      if (to.dataType === "bigint")
        return typeof raw === "string" || typeof raw === "number"
          ? String(raw)
          : (raw as FieldValue);
      if (
        [
          "text",
          "textarea",
          "email",
          "phone",
          "website",
          "picklist",
          "ownerlookup",
          "date",
          "datetime",
        ].includes(to.dataType)
      )
        return typeof raw === "string"
          ? raw
          : typeof raw === "object"
            ? JSON.stringify(raw)
            : String(raw);
      return raw as FieldValue;
    }
    const { field, value } = await this.known(source.ref);
    if (value === null) return null;
    if (to.dataType === field.dataType) return value;
    if (to.dataType === "date" && field.dataType === "datetime" && typeof value === "string")
      return zonedDay(new Date(value), this.timeZone);
    if (to.dataType === "datetime" && field.dataType === "date" && typeof value === "string")
      return new Date(startOfZonedDay(value, this.timeZone)).toISOString().replace(".000Z", "Z");
    if (["text", "textarea", "email", "phone", "website", "picklist"].includes(to.dataType))
      return this.text(`\${${source.ref}}`, undefined, true);
    if (to.dataType === "integer" && typeof value === "number") return Math.round(value);
    if (to.dataType === "bigint") return String(value);
    if (field.dataType === "bigint") return Number(value);
    return value;
  }

  /** The conditions of a list, with the references in their values filled in. */
  async criteria(criteria: RuleCriteria | null): Promise<Criteria | undefined> {
    if (!criteria) return undefined;
    const rows: RuleCriteria["rows"][number][] = [];
    for (const row of criteria.rows) {
      if (typeof row.value !== "string" || !tokensIn(row.value).length) {
        rows.push(row);
        continue;
      }
      const [only] = tokensIn(row.value);
      const whole = row.value.trim() === `\${${only}}`;
      const value = whole
        ? (await this.known(only as string)).value
        : await this.text(row.value, undefined, true);
      rows.push({
        ...row,
        value:
          value && typeof value === "object" && !Array.isArray(value) && "id" in value
            ? ((value as ModuleRecordReference).id as string)
            : value,
      });
    }
    return criteriaTree({ ...criteria, rows }) ?? undefined;
  }

  async meets(criteria: RuleCriteria): Promise<boolean> {
    const fields = new Map<string, FieldDefinition>();
    const values: Record<string, FieldValue> = {};
    for (const { field: ref } of criteria.rows) {
      const found = await this.known(ref);
      fields.set(ref, found.field);
      values[ref] =
        ref.startsWith("function.") && found.value !== null && typeof found.value !== "string"
          ? String(found.value)
          : found.value;
    }
    const tree = criteriaTree(criteria);
    const { ctx, now } = this.options;
    return (
      !tree ||
      matches(
        { id: "kiosk", fields: values },
        tree,
        { userId: ctx.userId, now, timeZone: this.timeZone, fiscalYear: ctx.fiscalYear },
        fields,
      )
    );
  }

  /** The field of an activity that names the record it belongs to. */
  parent(ref: string): Record<string, FieldValue> {
    const target = this.targets(ref);
    const [id] = target?.ids ?? [];
    const field = target && taskParentField(target.module);
    return target && id && field ? { [field]: { module: target.module, id } } : {};
  }
}
