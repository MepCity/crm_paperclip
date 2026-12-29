import { z } from "zod";
import type { AccessSnapshot } from "../access/types";
import { isAttachmentParent } from "../attachments/modules";
import { criteriaTree } from "../automation/model";
import { mergeFields } from "../automation/records";
import { parse } from "../automation/validate";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  isAppError,
  NotFoundError,
  RecordLockedError,
  ValidationError,
} from "../errors";
import { DEFAULT_ORGANIZATION_TIME_ZONE } from "../format";
import { coveringMasks, withMasks } from "../masking/access";
import type {
  FieldDefinition,
  FieldValue,
  ModuleMetadata,
  RecordData,
  RecordInput,
} from "../records/contract";
import { bundleOf } from "../records/fixture/made/store";
import { hiddenNameParts, withLegibleName } from "../records/fixture/person-names";
import { matches } from "../records/fixture/query";
import type { FixtureStore } from "../records/fixture/store";
import { lockStopsTransition } from "../records/locking";
import { isEmptyValue } from "../records/validation-rules";
import type { RecordWriteEvent } from "../records/write-observer";
import type { OrgContext } from "../tenancy/types";
import {
  type BlueprintTransition,
  type DuringItem,
  membershipKey,
  processStates,
  type TransitionColor,
} from "./model";
import {
  canSeeModule,
  loadPerformer,
  mayTake,
  ownsTransition,
  type Performer,
  transitionAccess,
} from "./people";
import {
  type ActiveProcess,
  type FieldMap,
  movedOn,
  processOf,
  type TransitionWrite,
} from "./process";
import { blueprintStore, ownerOf, storedRecord } from "./store";

/** The part of the record service a transition needs. */
export interface TransitionRecords {
  getModule(module: string): Promise<ModuleMetadata>;
  get(module: string, id: string): Promise<RecordData>;
  create(module: string, input: RecordInput): Promise<RecordData>;
  update(module: string, id: string, input: RecordInput): Promise<RecordData>;
  atomically?<T>(work: () => Promise<T>): Promise<T>;
}

export interface TransitionRecordsOptions {
  access?: AccessSnapshot;
  transition?: TransitionWrite & { event: NonNullable<RecordWriteEvent["transition"]> };
}

export interface BlueprintRunnerOptions {
  /** Records as the member sees and writes them. */
  records(ctx: OrgContext, options?: TransitionRecordsOptions): TransitionRecords;
  /** Records as the process sees them, whoever asks. */
  system(ctx: OrgContext): TransitionRecords;
  performer?(ctx: OrgContext): Promise<Performer>;
  /** Names of the kiosks, and whether this member finished them on the record since a moment. */
  kiosks?(
    ctx: OrgContext,
    ids: readonly string[],
    record: { module: string; recordId: string },
    since: string,
  ): Promise<ReadonlyMap<string, { name: string; finished: boolean }>>;
  now?: () => Date;
}

const recordKey = { module: z.string().min(1).max(100), recordId: z.string().min(1).max(100) };
const fieldValue: z.ZodType<FieldValue> = z.json() as never;
const formSchema = z.strictObject({
  ...recordKey,
  blueprintId: z.string().min(1).max(64),
  version: z.number().int(),
  transitionId: z.string().min(1).max(64),
  from: z.string().max(255),
  values: z.record(z.string().max(100), fieldValue).default({}),
  note: z.string().max(20_000).default(""),
  ticked: z.array(z.string().max(64)).max(2500).default([]),
});
const takeSchema = formSchema.extend({
  attachments: z.array(z.string().max(64)).max(50).default([]),
});
export type TransitionForm = z.input<typeof formSchema>;
export type TakeTransitionInput = z.input<typeof takeSchema>;

export type FormItem =
  | {
      kind: "field";
      id: string;
      /** Null when the member's profile hides the field; then only an administrator can help. */
      field: string | null;
      required: boolean;
      readOnly: boolean;
      value: FieldValue;
      /** The value comes from the draft and is not on the record yet. */
      drafted?: true;
    }
  | (Extract<DuringItem, { kind: "kiosk" }> & { name: string; finished: boolean })
  | Exclude<DuringItem, { kind: "field" | "kiosk" }>;

export interface OfferedTransition {
  id: string;
  name: string;
  color: TransitionColor;
  description: string;
  to: { value: string; label: string };
  form: FormItem[];
  /** What somebody typed earlier without finishing it. */
  draft: { note: string; ticked: readonly string[]; savedAt: string } | null;
  draftsAllowed: boolean;
}

/** Where a record stands in its process and what this member can do about it. */
export interface BlueprintStatus {
  blueprintId: string;
  name: string;
  version: number;
  field: string;
  state: { value: string; label: string };
  since: string;
  continuous: boolean;
  transitions: OfferedTransition[];
}

export interface BlueprintJob {
  module: string;
  recordId: string;
  name: string;
  owner: string | null;
  blueprintId: string;
  blueprint: string;
  /** The field whose value is the state. */
  field: string;
  state: { value: string; label: string };
  since: string;
  transitions: { id: string; name: string; color: TransitionColor }[];
}

interface Standing {
  performer: Performer;
  store: FixtureStore;
  metadata: ModuleMetadata;
  fields: FieldMap;
  /** The record with its computed values. */
  record: RecordData;
  process: ActiveProcess;
  offered: readonly BlueprintTransition[];
}

const recordMissing = () => new NotFoundError(errorText("recordNotFound", "Record not found."));
const denied = () => new ForbiddenError(undefined, "permission_denied");

/** A typed note as the note editor would store it. */
const noteHtml = (text: string) =>
  text
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const safe = line.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);
      return `<p>${safe || "<br>"}</p>`;
    })
    .join("");

const hasInput = ({ during }: BlueprintTransition) => during.some(({ kind }) => kind !== "message");

/** Takes records through their blueprints for the members who own the transitions. */
export class BlueprintRunner {
  constructor(private readonly options: BlueprintRunnerOptions) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private runtime(ctx: OrgContext) {
    return {
      userId: ctx.userId,
      now: this.now(),
      // A record is in the same state for everybody, so the days are those of the organization.
      timeZone: ctx.orgTimeZone ?? ctx.timeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE,
    };
  }

  private performer(ctx: OrgContext): Promise<Performer> {
    return (this.options.performer ?? loadPerformer)(ctx);
  }

  /** Null when no process holds the record, or its states are hidden from the member. */
  private async standing(
    ctx: OrgContext,
    module: string,
    recordId: string,
  ): Promise<Standing | null> {
    const store = await blueprintStore(ctx, () => this.now());
    const stored = storedRecord(store, module, recordId);
    if (!store.blueprintRecords.has(membershipKey(module, recordId)) || !stored) return null;
    const performer = await this.performer(ctx);
    if (!canSeeModule(performer, module)) return null;
    const system = this.options.system(ctx);
    const metadata = await system.getModule(module);
    const fields = new Map(metadata.fields.map((field) => [field.apiName, field]));
    const process = processOf(store, module, stored, fields);
    if (!process) return null;
    if (performer.snapshot.fieldAccess.get(module)?.get(process.blueprint.field) === "hidden")
      return null;
    const record = await system.get(module, recordId);
    const owner = ownerOf(stored);
    const runtime = this.runtime(ctx);
    const stopped = lockStopsTransition(store, module, stored, performer.snapshot.profileId);
    const offered = process.transitions.filter(({ before }) => {
      if (stopped) return false;
      if (!mayTake(performer, before.owners, owner)) return false;
      const tree = criteriaTree(before.criteria);
      return !tree || matches(record, tree, runtime, fields);
    });
    return { performer, store, metadata, fields, record, process, offered };
  }

  private raised({ performer, process }: Standing, module: string): AccessSnapshot {
    return transitionAccess(performer.snapshot, module, process.blueprint.field);
  }

  async status(ctx: OrgContext, module: string, recordId: string): Promise<BlueprintStatus | null> {
    const standing = await this.standing(ctx, module, recordId);
    if (!standing?.offered.length) {
      // Whoever cannot see the record does not learn that it is in a process either.
      await this.options.records(ctx).get(module, recordId);
      if (!standing) return null;
    }
    const { process, offered, fields, metadata, performer } = standing;
    const { blueprint, definition, membership, state } = process;
    const labels = this.labels(fields.get(blueprint.field));
    const access = this.raised(standing, module);
    const member = this.options.records(ctx, { access });
    const found = offered.length ? await member.get(module, recordId) : standing.record;
    // The page carries masks also for people who may lift them, as the page of the record does.
    const record = {
      ...found,
      fields: withMasks(found.fields, coveringMasks(performer.snapshot, module, true)),
    };
    const own = new Map(
      (offered.length ? (await member.getModule(module)).fields : []).map((field) => [
        field.apiName,
        field,
      ]),
    );
    const timeZone = ctx.timeZone ?? "UTC";
    const kiosks = await this.kiosks(ctx, offered, { module, recordId }, membership.since);
    const form = (transition: BlueprintTransition): FormItem[] => {
      const draft = membership.drafts?.[transition.id];
      return transition.during.flatMap((item): FormItem[] => {
        if (item.kind === "message")
          return [
            { ...item, text: mergeFields(item.text, record.fields, timeZone, [...own.values()]) },
          ];
        if (item.kind === "kiosk") {
          const kiosk = kiosks.get(item.kiosk);
          return [{ ...item, name: kiosk?.name ?? "", finished: kiosk?.finished ?? false }];
        }
        if (item.kind !== "field") return [item];
        if (!fields.has(item.field)) return [];
        const { id, required } = item;
        const definitionOf = own.get(item.field);
        if (!definitionOf)
          return [{ kind: "field", id, field: null, required, readOnly: true, value: null }];
        const readOnly =
          definitionOf.readOnly ||
          performer.snapshot.fieldAccess.get(module)?.get(item.field) === "read_only";
        const typed =
          draft &&
          Object.hasOwn(draft.values, item.field) &&
          !readOnly &&
          // Kept from before the field was masked.
          !definitionOf.masked;
        return [
          {
            kind: "field",
            id,
            field: item.field,
            required,
            readOnly,
            value: (typed ? draft.values[item.field] : record.fields[item.field]) ?? null,
            ...(typed ? { drafted: true as const } : {}),
          },
        ];
      });
    };
    return {
      blueprintId: blueprint.id,
      name: blueprint.name,
      version: definition.version,
      field: blueprint.field,
      state: { value: state, label: labels.get(state) ?? state },
      since: membership.since,
      continuous: definition.continuous,
      transitions: offered.map((transition) => {
        const draft = membership.drafts?.[transition.id];
        return {
          id: transition.id,
          name: transition.name,
          color: transition.color,
          description: transition.description,
          to: { value: transition.to, label: labels.get(transition.to) ?? transition.to },
          form: form(transition),
          draft: draft ? { note: draft.note, ticked: draft.ticked, savedAt: draft.savedAt } : null,
          draftsAllowed: this.keepsDrafts(definition.continuous, metadata, transition),
        };
      }),
    };
  }

  private async kiosks(
    ctx: OrgContext,
    transitions: readonly BlueprintTransition[],
    record: { module: string; recordId: string },
    since: string,
  ): Promise<ReadonlyMap<string, { name: string; finished: boolean }>> {
    const ids = transitions.flatMap(({ during }) =>
      during.flatMap((item) => (item.kind === "kiosk" ? [item.kiosk] : [])),
    );
    if (!ids.length || !this.options.kiosks) return new Map();
    return this.options.kiosks(ctx, [...new Set(ids)], record, since);
  }

  /** Whether a transition the member may take on this record now asks for the kiosk. */
  async asksForKiosk(
    ctx: OrgContext,
    { module, recordId }: { module: string; recordId: string },
    kioskId: string,
  ): Promise<boolean> {
    const standing = await this.standing(ctx, module, recordId);
    return Boolean(
      standing?.offered.some(({ during }) =>
        during.some((item) => item.kind === "kiosk" && item.kiosk === kioskId),
      ),
    );
  }

  private labels(field: FieldDefinition | undefined) {
    return new Map((field ? processStates(field) : []).map(({ value, label }) => [value, label]));
  }

  /** Half-filled forms are not kept where the next step opens by itself or the layout reacts. */
  private keepsDrafts(
    continuous: boolean,
    { layoutRules }: ModuleMetadata,
    transition: BlueprintTransition,
  ): boolean {
    return !continuous && !layoutRules?.length && hasInput(transition);
  }

  /** The chosen transition, if the record still stands where the member saw it. */
  private async chosen(
    ctx: OrgContext,
    input: z.output<typeof formSchema>,
  ): Promise<{ standing: Standing; transition: BlueprintTransition }> {
    const standing = await this.standing(ctx, input.module, input.recordId);
    if (!standing) {
      await this.options.records(ctx).get(input.module, input.recordId);
      throw movedOn();
    }
    const { process, offered, store } = standing;
    const transition = process.transitions.find(({ id }) => id === input.transitionId);
    const stored = storedRecord(store, input.module, input.recordId);
    if (!stored) throw recordMissing();
    if (transition && !mayTake(standing.performer, transition.before.owners, ownerOf(stored))) {
      await this.options.records(ctx).get(input.module, input.recordId);
      throw denied();
    }
    if (
      !transition ||
      process.blueprint.id !== input.blueprintId ||
      process.definition.version !== input.version ||
      process.state !== input.from
    )
      throw movedOn();
    if (lockStopsTransition(store, input.module, stored, standing.performer.snapshot.profileId))
      throw new RecordLockedError(
        errorText("recordLockedAction", "This record is locked, so this action is not possible."),
      );
    if (!offered.includes(transition))
      throw new ConflictError(
        errorText(
          "blueprintCriteria",
          "The record does not meet the conditions of this transition.",
        ),
      );
    const asked = new Set(
      transition.during.flatMap((item) => (item.kind === "field" ? [item.field] : [])),
    );
    const foreign = Object.keys(input.values).filter((name) => !asked.has(name));
    if (foreign.length)
      throw new ValidationError(Object.fromEntries(foreign.map((name) => [name, ["field"]])));
    return { standing, transition };
  }

  /** Files this member put on the record since it came into its present state. */
  private async attached(
    ctx: OrgContext,
    { module, recordId, attachments }: z.output<typeof takeSchema>,
    since: string,
  ): Promise<number> {
    if (!attachments.length || !isAttachmentParent(module)) return 0;
    const system = this.options.system(ctx);
    let count = 0;
    for (const id of new Set(attachments)) {
      const file = await system.get("Attachments", id).catch((error: unknown) => {
        if (isAppError(error) && error.code === "not_found") return null;
        throw error;
      });
      const parent = file?.fields.Parent_Id as { module?: string; id?: string } | null | undefined;
      const author = file?.fields.Created_By as { id?: string } | string | null | undefined;
      const created = Date.parse(String(file?.fields.Created_Time ?? ""));
      if (
        parent?.id === recordId &&
        parent.module === module &&
        (typeof author === "string" ? author : author?.id) === ctx.userId &&
        // Stored times are whole seconds.
        created >= Math.floor(Date.parse(since) / 1000) * 1000
      )
        count++;
    }
    return count;
  }

  /**
   * Moves the record on. The state, the fields and the note are one change: either all of it
   * happens or nothing. Of two members at once the second gets a conflict.
   */
  async take(ctx: OrgContext, body: unknown): Promise<BlueprintStatus | null> {
    const input = parse(takeSchema, body);
    const { module, recordId } = input;
    const { standing, transition } = await this.chosen(ctx, input);
    const { process, performer } = standing;
    const { blueprint, membership } = process;
    const attachments = await this.attached(ctx, input, membership.since);
    const kiosks = await this.kiosks(ctx, [transition], input, membership.since);
    const service = this.options.records(ctx, {
      access: this.raised(standing, module),
      transition: {
        module,
        recordId,
        blueprintId: blueprint.id,
        version: input.version,
        transitionId: transition.id,
        from: input.from,
        allowed: ({ before }, record) => mayTake(performer, before.owners, ownerOf(record)),
        submission: {
          note: input.note,
          ticked: input.ticked,
          attachments,
          kiosks: [...kiosks].flatMap(([id, { finished }]) => (finished ? [id] : [])),
        },
        event: {
          blueprintId: blueprint.id,
          blueprintName: blueprint.name,
          name: transition.name,
          actions: transition.after,
        },
      },
    });
    const work = async () => {
      await service.update(module, recordId, {
        ...input.values,
        [blueprint.field]: transition.to || null,
      });
      if (input.note.trim() && transition.during.some(({ kind }) => kind === "note"))
        await service.create("Notes", {
          Parent_Id: { module, id: recordId },
          Note_Title: transition.name,
          Note_Content: noteHtml(input.note),
        });
    };
    await (service.atomically ? service.atomically(work) : work());
    return this.status(ctx, module, recordId).catch((error: unknown) => {
      // The transition may have been the member's last business with the record.
      if (isAppError(error) && error.code === "not_found") return null;
      throw error;
    });
  }

  /** Keeps a half-filled form for whoever goes on with it; the state does not change. */
  async saveDraft(ctx: OrgContext, body: unknown): Promise<BlueprintStatus | null> {
    const input = parse(formSchema, body);
    const { module, recordId } = input;
    const { standing, transition } = await this.chosen(ctx, input);
    const { store, process, metadata, performer } = standing;
    if (!this.keepsDrafts(process.definition.continuous, metadata, transition))
      throw new ConflictError(
        errorText("blueprintNoDraft", "This transition cannot be saved as a draft."),
      );
    const denies = performer.snapshot.fieldAccess.get(module);
    // Whoever goes on with the form may not be allowed to see what was typed into a masked field.
    const masked = coveringMasks(performer.snapshot, module, true);
    const values = Object.fromEntries(
      Object.entries(input.values).filter(([name]) => !denies?.has(name) && !masked.has(name)),
    );
    const key = membershipKey(module, recordId);
    await store.transact(() => {
      const membership = store.blueprintRecords.get(key);
      const record = storedRecord(store, module, recordId);
      const now = record && processOf(store, module, record, standing.fields);
      if (
        !membership ||
        !now ||
        now.state !== input.from ||
        now.blueprint.id !== input.blueprintId ||
        now.definition.version !== input.version
      )
        throw movedOn();
      store.blueprintRecords = new Map(store.blueprintRecords).set(key, {
        ...membership,
        drafts: {
          ...membership.drafts,
          [transition.id]: {
            values,
            note: input.note,
            ticked: input.ticked,
            savedBy: ctx.userId,
            savedAt: this.now().toISOString(),
          },
        },
      });
    });
    return this.status(ctx, module, recordId);
  }

  /**
   * Records waiting for a transition, the longest first. `mine` are the member's own as a
   * transition owner; `all` adds those they may take as a superior or administrator.
   */
  async waiting(ctx: OrgContext, scope: "mine" | "all" = "mine"): Promise<BlueprintJob[]> {
    const store = await blueprintStore(ctx, () => this.now());
    if (!store.blueprintRecords.size) return [];
    const performer = await this.performer(ctx);
    const system = this.options.system(ctx);
    const runtime = this.runtime(ctx);
    const modules = new Map<string, FieldMap>();
    const jobs: BlueprintJob[] = [];
    for (const { module, recordId } of store.blueprintRecords.values()) {
      const stored = storedRecord(store, module, recordId);
      if (!stored || !canSeeModule(performer, module)) continue;
      if (lockStopsTransition(store, module, stored, performer.snapshot.profileId)) continue;
      let fields = modules.get(module);
      if (!fields) {
        fields = new Map(
          (await system.getModule(module)).fields.map((field) => [field.apiName, field]),
        );
        modules.set(module, fields);
      }
      const process = processOf(store, module, stored, fields);
      if (!process) continue;
      const { blueprint, membership, state } = process;
      const access = performer.snapshot.fieldAccess.get(module);
      if (access?.get(blueprint.field) === "hidden") continue;
      const owner = ownerOf(stored);
      const asks = scope === "mine" ? ownsTransition : mayTake;
      const own = process.transitions.filter(({ before }) => asks(performer, before.owners, owner));
      if (!own.length) continue;
      const record = own.some(({ before }) => before.criteria)
        ? await system.get(module, recordId)
        : stored;
      const known = fields;
      const transitions = own.filter(({ before }) => {
        const tree = criteriaTree(before.criteria);
        return !tree || matches(record, tree, runtime, known);
      });
      if (!transitions.length) continue;
      const nameField = bundleOf(module)?.displayNameField ?? "";
      const denied = new Set([...(access ?? [])].flatMap(([k, v]) => (v === "hidden" ? [k] : [])));
      const shown = withLegibleName(stored, hiddenNameParts(nameField, denied));
      const name = denied.has(nameField) ? null : shown.fields[nameField];
      jobs.push({
        module,
        recordId,
        name: isEmptyValue(name) ? recordId : String(name),
        owner,
        blueprintId: blueprint.id,
        blueprint: blueprint.name,
        field: blueprint.field,
        state: {
          value: state,
          label: this.labels(fields.get(blueprint.field)).get(state) ?? state,
        },
        since: membership.since,
        transitions: transitions.map(({ id, name: title, color }) => ({ id, name: title, color })),
      });
    }
    return jobs.sort((a, b) => a.since.localeCompare(b.since));
  }
}
