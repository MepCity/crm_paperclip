import { randomUUID } from "node:crypto";
import { assertSetupOpen, openSetups } from "../access/team-setup";
import { isAttachmentParent } from "../attachments/modules";
import type { ActionItem, RuleAction } from "../automation/model";
import { criteriaTree } from "../automation/model";
import { finish, parse } from "../automation/validate";

import { widgetPlacementKey } from "../client-code/widget-places";
import { ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import { DEFAULT_ORGANIZATION_TIME_ZONE } from "../format";
import type { FieldDefinition } from "../records/contract";
import { offeredField } from "../records/field-dependencies";
import type { FixtureRecordService } from "../records/fixture";
import { bundleOf } from "../records/fixture/made/store";
import { validateCriteria } from "../records/fixture/query";
import type { FixtureStore } from "../records/fixture/store";
import type { RecordHistoryEvent } from "../records/history";
import { baselineLayoutId } from "../records/metadata";
import { PIPELINE_FIELD } from "../records/pipelines";
import type { OrgContext } from "../tenancy/types";

import { type Span, spanOf, type UsagePeriod } from "../usage-period";
import {
  BLUEPRINT_LIMITS,
  type BlueprintDefinition,
  type BlueprintEventAction,
  type BlueprintMembership,
  emptyDefinition,
  headSchema,
  membershipKey,
  processStates,
  type StoredBlueprint,
  stateOf,
  transitionsFrom,
} from "./model";
import { accepts, type BlueprintEvent, enteredEvent, type FieldMap, processOf } from "./process";
import { isSample } from "./samples";
import { appendBlueprintEvents, blueprintStore, storedRecord } from "./store";
import {
  type ActiveRecord,
  type BlueprintUsage,
  type CompletedRecord,
  recordUsageOf,
  type StateTime,
  type UsageInput,
  usageOf,
} from "./usage";
import { assertPublishable, parseDefinition, parseNewBlueprint } from "./validate";

export interface BlueprintSetupOptions {
  /** Throws unless the caller may manage automation. */
  assertManager: (ctx: OrgContext) => Promise<void>;
  /** The caller's own view of the records, for choosing some of them. */
  records: (ctx: OrgContext) => Pick<FixtureRecordService, "getModule" | "readAll">;
  /** Ids of the module's assignment rules an action may name. */
  assignmentRules: (ctx: OrgContext, module: string) => Promise<readonly string[]>;
  /** Actions kept by themselves that the module's transitions may name. */
  savedActions?: (
    ctx: OrgContext,
    module: string,
  ) => Promise<readonly { id: string; kind: RuleAction["kind"] }[]>;
  /** Whether the caller may bring in what runs with the rights of somebody else. */
  isAdmin?: (ctx: OrgContext) => Promise<boolean>;
  /** Kiosks that are switched on; a transition may ask for one of its own module or of none. */
  kiosks?: (ctx: OrgContext) => Promise<readonly { id: string; module: string | null }[]>;
  now?: () => Date;
}

export interface BlueprintRow extends StoredBlueprint {
  /** Records inside it now. */
  records: number;
}

/** What happens to the records inside a blueprint that changes. */
export type ExistingRecords = "keep" | "release";

export interface RecordChoice {
  id: string;
  name: string;
  state: string;
  stateLabel: string;
}

/** Records of one list of the usage page. */
export interface NamedRecords<Row> {
  rows: (Row & { name: string })[];
  /** Further rows the list has no room for. */
  more: number;
  /** Records the caller may not open. */
  hidden: number;
  /** Records that have been deleted since. */
  deleted: number;
}
export interface BlueprintRecordUsage {
  active: NamedRecords<ActiveRecord>;
  completed: NamedRecords<CompletedRecord>;
  states: NamedRecords<StateTime>;
}
export interface BlueprintModuleUsage {
  module: string;
  blueprints: { id: string; name: string; records: number }[];
  none: number;
  total: number;
}

const CANDIDATES = 200;
const missing = () => new NotFoundError(errorText("blueprintNotFound", "Blueprint not found."));
const stale = () =>
  new ConflictError(
    errorText("blueprintChanged", "Somebody else changed this blueprint. Open it again."),
  );
const fieldMap = (fields: readonly FieldDefinition[]) =>
  new Map(fields.map((field) => [field.apiName, field]));

/** Setup of blueprints. Every call checks the caller's profile. */
export class BlueprintSetup {
  constructor(private readonly options: BlueprintSetupOptions) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  /** With the id or the module of what is asked for, which a closed team module hides. */
  private async open(ctx: OrgContext, id?: string, module?: string): Promise<FixtureStore> {
    await this.options.assertManager(ctx);
    const store = await blueprintStore(ctx, () => this.now());
    await assertSetupOpen(ctx, [module, id && store.blueprints.get(id)?.module], missing);
    return store;
  }

  private async fields(ctx: OrgContext, module: string): Promise<FieldMap> {
    return fieldMap((await this.options.records(ctx).getModule(module)).fields);
  }

  /** The fields as the blueprint uses them: its stages are those of its pipeline. */
  private async processFields(ctx: OrgContext, blueprint: StoredBlueprint): Promise<FieldMap> {
    const { fields, fieldDependencies } = await this.options
      .records(ctx)
      .getModule(blueprint.module);
    if (blueprint.pipeline === undefined) return fieldMap(fields);
    const values = { [PIPELINE_FIELD]: blueprint.pipeline };
    return fieldMap(
      fields.map((field) =>
        field.apiName === blueprint.field ? offeredField(fieldDependencies, field, values) : field,
      ),
    );
  }

  private found(store: FixtureStore, id: string): StoredBlueprint {
    const blueprint = store.blueprints.get(id);
    if (!blueprint || blueprint.removed) throw missing();
    return blueprint;
  }

  private row(store: FixtureStore, blueprint: StoredBlueprint): BlueprintRow {
    let records = 0;
    for (const member of store.blueprintRecords.values())
      if (
        member.blueprintId === blueprint.id &&
        storedRecord(store, member.module, member.recordId)
      )
        records++;
    return structuredClone({ ...blueprint, records });
  }

  private sorted(store: FixtureStore, module?: string): StoredBlueprint[] {
    return [...store.blueprints.values()]
      .filter((item) => !item.removed && (!module || item.module === module))
      .sort(
        (a, b) =>
          a.module.localeCompare(b.module) ||
          a.position - b.position ||
          a.createdAt.localeCompare(b.createdAt),
      );
  }

  async list(ctx: OrgContext): Promise<BlueprintRow[]> {
    const store = await this.open(ctx);
    return (await openSetups(ctx, this.sorted(store))).map((item) => this.row(store, item));
  }

  /** What the timelines hold for every blueprint, also for those that were deleted. */
  private async usageInputs(ctx: OrgContext): Promise<UsageInput[]> {
    const store = await this.open(ctx);
    const events = new Map<string, RecordHistoryEvent[]>();
    for (const event of store.history.values()) {
      if (event.kind !== "blueprint_action") continue;
      const id = String((event.payload as { blueprintId?: unknown } | undefined)?.blueprintId);
      const list = events.get(id);
      if (list) list.push(event);
      else events.set(id, [event]);
    }
    for (const list of events.values())
      list.sort((a, b) => a.sequence - b.sequence || a.ordinal - b.ordinal);
    const inside = new Map<string, { membership: BlueprintMembership; value: unknown }[]>();
    for (const membership of store.blueprintRecords.values()) {
      const record = storedRecord(store, membership.module, membership.recordId);
      const field = store.blueprints.get(membership.blueprintId)?.field;
      if (!record || !field) continue;
      const list = inside.get(membership.blueprintId) ?? [];
      list.push({ membership, value: record.fields[field] });
      inside.set(membership.blueprintId, list);
    }
    const present = this.sorted(store);
    const deleted = [...events].flatMap(([id, list]) => {
      const last = list.at(-1);
      if (!last || present.some((item) => item.id === id)) return [];
      const { blueprint, field } = last.payload as { blueprint?: unknown; field?: unknown };
      return [
        {
          ...{ id, name: String(blueprint ?? id), module: last.stream.module },
          ...{ field: String(field ?? ""), enabled: false, deleted: true },
        },
      ];
    });
    const now = this.now();
    const inputs: UsageInput[] = [];
    for (const blueprint of await openSetups(ctx, [...present, ...deleted])) {
      // The module or the field can be gone too, or closed to the caller: the events have names.
      const fields = await this.fields(ctx, blueprint.module).catch(() => null);
      inputs.push({
        ...{ blueprint, now, field: fields?.get(blueprint.field) },
        events: events.get(blueprint.id) ?? [],
        inside: inside.get(blueprint.id) ?? [],
      });
    }
    return inputs;
  }

  private span(ctx: OrgContext, period: UsagePeriod): Span {
    return spanOf(period, this.now(), ctx.timeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE);
  }

  /** What records did in every blueprint, from their timelines. */
  async usage(ctx: OrgContext, period: UsagePeriod = "all"): Promise<BlueprintUsage[]> {
    const span = this.span(ctx, period);
    return (await this.usageInputs(ctx)).map((input) => usageOf(input, span));
  }

  /** How many records of each module are in which of its blueprints now, or in none. */
  async usageModules(ctx: OrgContext): Promise<BlueprintModuleUsage[]> {
    const store = await this.open(ctx);
    const rows = await this.list(ctx);
    return [...new Set(rows.map(({ module }) => module))].map((module) => {
      const blueprints = rows
        .filter((row) => row.module === module)
        .map(({ id, name, records }) => ({ id, name, records }));
      let total = 0;
      // A converted lead is no lead any more.
      for (const record of store.modules.get(module)?.records.values() ?? [])
        if (record.fields.Converted__s !== true) total++;
      const linked = blueprints.reduce((sum, { records }) => sum + records, 0);
      return { module, blueprints, none: Math.max(0, total - linked), total };
    });
  }

  /**
   * The records behind the figures of one blueprint. Only those the caller may open are named;
   * of the others the caller learns how many there are.
   */
  async usageRecords(
    ctx: OrgContext,
    id: string,
    period: UsagePeriod = "all",
  ): Promise<BlueprintRecordUsage> {
    const store = await this.open(ctx);
    const input = (await this.usageInputs(ctx)).find(({ blueprint }) => blueprint.id === id);
    if (!input) throw missing();
    const { module } = input.blueprint;
    const found = recordUsageOf(input, this.span(ctx, period));
    const names = new Map<string, string>();
    const displayName = bundleOf(module)?.displayNameField ?? "id";
    // Whoever may not read the state field is not told which record is in which state either.
    if (input.field)
      for (const record of await this.options
        .records(ctx)
        .readAll(module, { fields: [displayName] }))
        names.set(record.id, String(record.fields[displayName] || record.id));
    const named = <Row extends { recordId: string }>(rows: readonly Row[]) => {
      const present = rows.filter(({ recordId }) => storedRecord(store, module, recordId));
      const open = present.flatMap((row) => {
        const name = names.get(row.recordId);
        return name === undefined ? [] : [{ ...row, name }];
      });
      const count = (list: readonly Row[]) => new Set(list.map(({ recordId }) => recordId)).size;
      return {
        rows: open.slice(0, CANDIDATES),
        more: open.length - Math.min(open.length, CANDIDATES),
        hidden: count(present) - count(open),
        deleted: count(rows) - count(present),
      };
    };
    return {
      active: named(found.active),
      completed: named(
        // One that is on its way again, here or in another blueprint, has not finished.
        found.completed.filter(
          ({ recordId }) => !store.blueprintRecords.has(membershipKey(module, recordId)),
        ),
      ),
      states: named(found.states),
    };
  }

  async get(ctx: OrgContext, id: string): Promise<BlueprintRow> {
    const store = await this.open(ctx, id);
    return this.row(store, this.found(store, id));
  }

  private assertName(store: FixtureStore, module: string, name: string, id?: string) {
    const taken = this.sorted(store, module).some(
      (item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken)
      throw new ValidationError({
        name: [errorText("blueprintName", "The module already has a blueprint with this name.")],
      });
  }

  /** Stores a new version of one blueprint; the revision tells two editors apart. */
  private async change(
    ctx: OrgContext,
    id: string,
    revision: number | null,
    work: (blueprint: StoredBlueprint, store: FixtureStore) => Partial<StoredBlueprint>,
  ): Promise<BlueprintRow> {
    const store = await this.open(ctx, id);
    return store.transact(() => {
      const blueprint = this.found(store, id);
      if (revision !== null && blueprint.revision !== revision) throw stale();
      const next: StoredBlueprint = {
        ...blueprint,
        ...work(blueprint, store),
        revision: blueprint.revision + 1,
        updatedBy: ctx.userId,
        updatedAt: this.now().toISOString(),
      };
      store.blueprints = new Map(store.blueprints).set(id, next);
      return this.row(store, next);
    });
  }

  async create(ctx: OrgContext, input: unknown): Promise<BlueprintRow> {
    const module = String((input as { module?: unknown } | null)?.module ?? "");
    const store = await this.open(ctx, undefined, module);
    const fields = await this.fields(ctx, module).catch(() => null);
    const { criteria, continuous, pipeline, ...head } = parseNewBlueprint(
      input,
      fields ? [...fields.values()] : [],
    );
    const pipelines = module === "Deals" ? fields?.get(PIPELINE_FIELD) : undefined;
    const ofPipeline =
      pipelines && !pipelines.custom && head.field === "Stage"
        ? { pipeline: pipeline ?? String(pipelines.defaultValue ?? "") }
        : {};
    if (
      ofPipeline.pipeline !== undefined &&
      !pipelines?.picklist?.some(({ storedValue }) => storedValue === ofPipeline.pipeline)
    )
      throw new ValidationError({ pipeline: ["field"] });
    return store.transact(() => {
      const existing = this.sorted(store, head.module);
      if (existing.length >= BLUEPRINT_LIMITS.perModule)
        throw new ValidationError({
          module: [
            errorText("blueprintLimit", "A module can have 200 blueprints at most.", {
              count: BLUEPRINT_LIMITS.perModule,
            }),
          ],
        });
      this.assertName(store, head.module, head.name);
      const at = this.now().toISOString();
      const blueprint: StoredBlueprint = {
        id: randomUUID(),
        ...head,
        ...ofPipeline,
        layoutId: baselineLayoutId(head.module),
        enabled: false,
        position: Math.max(0, ...existing.map(({ position }) => position)) + 1,
        draft: emptyDefinition(criteria, continuous),
        published: null,
        revision: 1,
        createdBy: ctx.userId,
        createdAt: at,
        updatedBy: ctx.userId,
        updatedAt: at,
      };
      store.blueprints = new Map(store.blueprints).set(blueprint.id, blueprint);
      return this.row(store, blueprint);
    });
  }

  /** Keeps unfinished work; records go on with the published version. */
  async saveDraft(
    ctx: OrgContext,
    id: string,
    revision: number,
    input: { head: unknown; definition: unknown },
  ): Promise<BlueprintRow> {
    const head = parse(headSchema, input.head);
    const draft = parseDefinition(input.definition);
    return this.change(ctx, id, revision, (blueprint, store) => {
      this.assertName(store, blueprint.module, head.name, id);
      this.checkWidgets(ctx, store, draft);
      return { ...head, draft };
    });
  }

  private checkWidgets(
    ctx: OrgContext,
    store: FixtureStore,
    definition: BlueprintDefinition,
  ): void {
    const placed = definition.transitions.flatMap(({ during }, index) =>
      during.flatMap((item) => (item.kind === "widget" ? [{ id: item.widget, index }] : [])),
    );
    if (!placed.length) return;
    store.alsoInCommit(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        widgetPlacementKey(ctx.orgId),
      ]);
      const { rows } = await tx.query<{ id: string }>(
        "SELECT id FROM widgets WHERE organization_id = $1 AND type = 'blueprint' AND active",
        [ctx.orgId],
      );
      const active = new Set(rows.map(({ id }) => id));
      finish(
        Object.fromEntries(
          placed
            .filter(({ id }) => !active.has(id))
            .map(({ index }) => [`transitions.${index}.during`, ["widget_missing"]]),
        ),
      );
    });
  }

  private async assertActions(
    ctx: OrgContext,
    { module, published }: StoredBlueprint,
    definition: BlueprintDefinition,
  ) {
    const problems: Record<string, string[]> = {};
    const named = (action: ActionItem) =>
      action.kind === "assign_owner" && action.to.kind === "rule" ? action.to.id : null;
    const rules = definition.transitions.some(({ after }) => after.some(named))
      ? await this.options.assignmentRules(ctx, module)
      : [];
    const saved = definition.transitions.some(({ after }) =>
      after.some(({ kind }) => kind === "saved"),
    )
      ? ((await this.options.savedActions?.(ctx, module)) ?? [])
      : [];
    // A circuit runs in the name of whoever published it: as in rules, only administrators
    // choose one, and others may leave it where it is.
    const kept = new Set(
      published?.transitions.flatMap(({ after }) =>
        after.flatMap((action) => (action.kind === "saved" ? [action.actionId] : [])),
      ),
    );
    const admin =
      !saved.some(({ kind }) => kind === "circuit") || (await this.options.isAdmin?.(ctx)) === true;
    definition.transitions.forEach(({ after, during }, index) => {
      after.forEach((action, position) => {
        const rule = named(action);
        if (rule && !rules.includes(rule))
          problems[`transitions.${index}.after.${position}`] = ["assignment_rule"];
        if (action.kind !== "saved") return;
        const kind = saved.find(({ id }) => id === action.actionId)?.kind;
        // Nobody is named there with whose rights a function would run.
        if (!kind || kind === "function")
          problems[`transitions.${index}.after.${position}`] = [kind ? "function" : "saved_action"];
        else if (kind === "circuit" && !admin && !kept.has(action.actionId))
          problems[`transitions.${index}.after.${position}`] = ["circuit_admin"];
      });
      if (!isAttachmentParent(module) && during.some((i) => i.kind === "attachment"))
        problems[`transitions.${index}.during`] = ["attachment"];
    });
    finish(problems);
  }

  private async assertKiosks(
    ctx: OrgContext,
    module: string,
    { transitions }: BlueprintDefinition,
  ): Promise<void> {
    const asked = transitions.flatMap(({ during }, at) =>
      during.flatMap((item, position) =>
        item.kind === "kiosk"
          ? [{ id: item.kiosk, path: `transitions.${at}.during.${position}` }]
          : [],
      ),
    );
    if (!asked.length) return;
    const usable = new Set(
      ((await this.options.kiosks?.(ctx)) ?? [])
        .filter((kiosk) => !kiosk.module || kiosk.module === module)
        .map(({ id }) => id),
    );
    finish(
      Object.fromEntries(
        asked.filter(({ id }) => !usable.has(id)).map(({ path }) => [path, ["kiosk"]]),
      ),
    );
  }

  /**
   * Puts a version to work and switches the blueprint on. Records inside the earlier version go
   * on with this one, as far as it knows their state, or leave the process.
   */
  async publish(
    ctx: OrgContext,
    id: string,
    revision: number,
    input: { head: unknown; definition: unknown },
    existing: ExistingRecords = "keep",
  ): Promise<{ blueprint: BlueprintRow; released: number }> {
    const head = parse(headSchema, input.head);
    const definition = parseDefinition(input.definition);
    const store = await this.open(ctx, id);
    const target = this.found(store, id);
    const { module, field } = target;
    const fields = await this.processFields(ctx, target);
    assertPublishable(definition, field, [...fields.values()]);
    await this.assertActions(ctx, target, definition);
    await this.assertKiosks(ctx, module, definition);
    let released = 0;
    const blueprint = await this.change(ctx, id, revision, (current) => {
      this.checkWidgets(ctx, store, definition);
      this.assertName(store, module, head.name, id);
      const published = {
        ...definition,
        version: (current.published?.version ?? 0) + 1,
        publishedAt: this.now().toISOString(),
      };
      released = this.release(ctx, store, { ...current, ...head }, fields, (member, state) =>
        existing === "release" || !transitionsFrom(published, state).length ? null : member,
      );
      return { ...head, draft: null, published, enabled: true };
    });
    return { blueprint, released };
  }

  /** Goes back to the published version; a blueprint that never had one cannot. */
  discardDraft(ctx: OrgContext, id: string, revision: number): Promise<BlueprintRow> {
    return this.change(ctx, id, revision, (blueprint) => {
      if (!blueprint.published) throw stale();
      return { draft: null };
    });
  }

  /**
   * Off, no record enters any more. Those inside either finish by the published version or are
   * let out, so none stays behind a field nobody can change.
   */
  async setEnabled(
    ctx: OrgContext,
    id: string,
    enabled: boolean,
    existing: ExistingRecords = "keep",
  ): Promise<{ blueprint: BlueprintRow; released: number }> {
    const store = await this.open(ctx, id);
    const target = this.found(store, id);
    const fields = await this.processFields(ctx, target);
    if (enabled) {
      if (!target.published)
        throw new ConflictError(
          errorText("blueprintUnpublished", "Publish the blueprint before you switch it on."),
        );
      assertPublishable(target.published, target.field, [...fields.values()]);
    }
    let released = 0;
    const blueprint = await this.change(ctx, id, null, (current) => {
      if (!enabled && existing === "release")
        released = this.release(ctx, store, current, fields, () => null);
      return { enabled };
    });
    return { blueprint, released };
  }

  async remove(ctx: OrgContext, id: string): Promise<{ name: string; module: string }> {
    const store = await this.open(ctx, id);
    const { name, module } = this.found(store, id);
    const fields = await this.fields(ctx, module);
    await store.transact(() => {
      const blueprint = this.found(store, id);
      this.release(ctx, store, blueprint, fields, () => null);
      const blueprints = new Map(store.blueprints);
      if (isSample(id))
        blueprints.set(id, { ...blueprint, enabled: false, draft: null, removed: true });
      else blueprints.delete(id);
      store.blueprints = blueprints;
    });
    return { name, module };
  }

  /** A switched-off copy: the version to look at becomes the draft of the new one. */
  async copy(ctx: OrgContext, id: string, copyName: string): Promise<BlueprintRow> {
    const store = await this.open(ctx, id);
    return store.transact(() => {
      const source = this.found(store, id);
      const siblings = this.sorted(store, source.module);
      const taken = new Set(siblings.map(({ name }) => name.toLowerCase()));
      let name = "";
      for (let count = 1; !name || taken.has(name.toLowerCase()); count++) {
        const suffix = count === 1 ? "" : ` ${count}`;
        name = copyName.trim().slice(0, BLUEPRINT_LIMITS.name - suffix.length) + suffix;
      }
      const at = this.now().toISOString();
      const {
        version: _version,
        publishedAt: _publishedAt,
        ...published
      } = source.published ?? {
        ...emptyDefinition(),
        version: 0,
        publishedAt: at,
      };
      const draft = source.draft ?? published;
      this.checkWidgets(ctx, store, draft);
      const { excluded: _excluded, ...rest } = source;
      const copy: StoredBlueprint = {
        ...rest,
        id: randomUUID(),
        name,
        enabled: false,
        position: Math.max(0, ...siblings.map(({ position }) => position)) + 1,
        draft,
        published: null,
        revision: 1,
        createdBy: ctx.userId,
        createdAt: at,
        updatedBy: ctx.userId,
        updatedAt: at,
      };
      store.blueprints = new Map(store.blueprints).set(copy.id, copy);
      return this.row(store, copy);
    });
  }

  /** A record that fits several blueprints of its module enters the first. */
  async reorder(ctx: OrgContext, module: string, ids: readonly string[]): Promise<void> {
    const store = await this.open(ctx, undefined, module);
    await store.transact(() => {
      const present = this.sorted(store, module).map(({ id }) => id);
      if (present.length !== ids.length || present.some((id) => !ids.includes(id))) throw stale();
      const blueprints = new Map(store.blueprints);
      ids.forEach((id, index) => {
        blueprints.set(id, { ...this.found(store, id), position: index + 1 });
      });
      store.blueprints = blueprints;
    });
  }

  /** Lets out the members that `keep` answers null for; returns how many left. */
  private release(
    ctx: OrgContext,
    store: FixtureStore,
    blueprint: StoredBlueprint,
    fields: FieldMap,
    keep: (member: BlueprintMembership, state: string) => BlueprintMembership | null,
  ): number {
    const now = this.now();
    const members = new Map(store.blueprintRecords);
    const field = fields.get(blueprint.field);
    const labels = new Map(
      (field ? processStates(field) : []).map(({ value, label }) => [value, label]),
    );
    const events: BlueprintEvent[] = [];
    let released = 0;
    for (const [key, member] of members) {
      if (member.blueprintId !== blueprint.id) continue;
      const record = storedRecord(store, member.module, member.recordId);
      const state = stateOf(record?.fields[blueprint.field]);
      const kept = record ? keep(member, state) : null;
      if (kept) {
        members.set(key, kept);
        continue;
      }
      members.delete(key);
      if (!record) continue;
      released++;
      events.push({
        module: member.module,
        recordId: member.recordId,
        payload: {
          blueprintId: blueprint.id,
          blueprint: blueprint.name,
          field: blueprint.field,
          action: "left" satisfies BlueprintEventAction,
          from: state,
          fromLabel: labels.get(state) ?? state,
          to: state,
          toLabel: labels.get(state) ?? state,
          seconds: Math.max(0, Math.round((now.getTime() - Date.parse(member.since)) / 1000)),
        },
      });
    }
    store.blueprintRecords = members;
    appendBlueprintEvents(store, { id: ctx.userId, name: ctx.userId }, now, events);
    return released;
  }

  /** Existing records that could enter (`include`) or are inside (`exclude`), to choose from. */
  async candidates(
    ctx: OrgContext,
    id: string,
    mode: "include" | "exclude",
    criteria: Parameters<typeof criteriaTree>[0] = null,
    search = "",
  ): Promise<{ records: RecordChoice[]; total: number }> {
    const found = await this.choices(ctx, id, mode, criteria, search);
    return { records: found.slice(0, CANDIDATES), total: found.length };
  }

  private async choices(
    ctx: OrgContext,
    id: string,
    mode: "include" | "exclude",
    criteria: Parameters<typeof criteriaTree>[0] = null,
    search = "",
  ): Promise<RecordChoice[]> {
    const store = await this.open(ctx, id);
    const blueprint = this.found(store, id);
    const { module, field: name } = blueprint;
    const service = this.options.records(ctx);
    const { fields } = await service.getModule(module);
    const known = fieldMap(fields);
    const field = known.get(name);
    if (!field) return [];
    let filters: ReturnType<typeof criteriaTree> = null;
    if (criteria)
      try {
        filters = criteriaTree(criteria);
        if (filters) validateCriteria(filters, known);
      } catch {
        throw new ValidationError({ criteria: ["criteria"] });
      }
    const rows = await service.readAll(module, {
      ...(filters ? { filters } : {}),
      fields: fields.map(({ apiName }) => apiName),
    });
    const runtime = {
      userId: ctx.userId,
      now: this.now(),
      timeZone: ctx.orgTimeZone ?? ctx.timeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE,
    };
    const labels = new Map(processStates(field).map((item) => [item.value, item.label]));
    const displayName = bundleOf(module)?.displayNameField ?? "id";
    const wanted = search.trim().toLocaleLowerCase("tr");
    const { excluded: _excluded, ...open } = blueprint;
    return rows.flatMap((record) => {
      const stored = storedRecord(store, module, record.id);
      if (!stored) return [];
      const member = store.blueprintRecords.get(`${module}:${record.id}`);
      const active = processOf(store, module, stored, known);
      if (
        mode === "exclude"
          ? active?.blueprint.id !== id
          : active !== null || member?.blueprintId === id || !accepts(open, record, known, runtime)
      )
        return [];
      const label = String(record.fields[displayName] || record.id);
      if (wanted && !label.toLocaleLowerCase("tr").includes(wanted)) return [];
      const state = stateOf(stored.fields[name]);
      return [{ id: record.id, name: label, state, stateLabel: labels.get(state) ?? state }];
    });
  }

  /** Puts existing records into the process in their present state; returns how many entered. */
  async include(ctx: OrgContext, id: string, recordIds: readonly string[]): Promise<number> {
    const store = await this.open(ctx, id);
    const { module } = this.found(store, id);
    const fields = await this.fields(ctx, module);
    const chosen = new Set(recordIds);
    // Criteria need the caller's view of the record; its state is asked again inside the write.
    const allowed = new Set(
      (await this.choices(ctx, id, "include"))
        .map((record) => record.id)
        .filter((recordId) => chosen.has(recordId)),
    );
    return store.transact(() => {
      const blueprint = this.found(store, id);
      if (!blueprint.enabled || !blueprint.published)
        throw new ConflictError(
          errorText("blueprintOff", "Switch the blueprint on before you include records."),
        );
      const now = this.now();
      const members = new Map(store.blueprintRecords);
      const events: BlueprintEvent[] = [];
      for (const recordId of allowed) {
        const record = storedRecord(store, module, recordId);
        if (!record || record.fields.Converted__s === true) continue;
        if (processOf(store, module, record, fields)) continue;
        const state = stateOf(record.fields[blueprint.field]);
        if (!transitionsFrom(blueprint.published, state).length) continue;
        members.set(`${module}:${recordId}`, {
          module,
          recordId,
          blueprintId: id,
          enteredAt: now.toISOString(),
          since: now.toISOString(),
        });
        events.push(enteredEvent(blueprint, record, fields));
      }
      if (!events.length) return 0;
      store.blueprintRecords = members;
      const left = blueprint.excluded?.filter((recordId) => !allowed.has(recordId));
      if (left?.length !== blueprint.excluded?.length)
        store.blueprints = new Map(store.blueprints).set(id, {
          ...blueprint,
          excluded: left ?? [],
        });
      appendBlueprintEvents(store, { id: ctx.userId, name: ctx.userId }, now, events);
      return events.length;
    });
  }

  /** Takes records out; they stay out until somebody includes them again. */
  async exclude(ctx: OrgContext, id: string, recordIds: readonly string[]): Promise<number> {
    const store = await this.open(ctx, id);
    const { module } = this.found(store, id);
    const fields = await this.fields(ctx, module);
    const chosen = new Set(recordIds);
    return store.transact(() => {
      const blueprint = this.found(store, id);
      const count = this.release(ctx, store, blueprint, fields, (member) =>
        chosen.has(member.recordId) ? null : member,
      );
      if (count)
        store.blueprints = new Map(store.blueprints).set(id, {
          ...blueprint,
          excluded: [...new Set([...(blueprint.excluded ?? []), ...chosen])],
        });
      return count;
    });
  }
}
