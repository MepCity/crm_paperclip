import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { catalogueNameOf } from "../access/catalogue";
import { throughChannel } from "../access/channel";
import { getAccessSnapshot } from "../access/context";
import { can } from "../access/evaluate";
import { iso, isUuid, type Row, rowsOf } from "../approvals/shared";
import { uploadedKioskFiles } from "../attachments/record-files";
import { parse } from "../automation/validate";
import { BlockedAddressError, type WebhookSender } from "../automation/webhook";
import {
  ConflictError,
  type ErrorText,
  errorText,
  ForbiddenError,
  isAppError,
  NotFoundError,
  ValidationError,
} from "../errors";
import type { KioskFunctionResult, KioskFunctionRun } from "../functions";
import { FUNCTION_LIMITS } from "../functions/limits";
import { toArgument } from "../functions/values";
import { coverValue, isClosed, isMaskText } from "../masking/model";
import type {
  ConvertLeadInput,
  FieldDefinition,
  FieldValue,
  ModuleRecordReference,
  RecordData,
  RecordInput,
} from "../records/contract";
import {
  IMAGE_TYPES,
  isFileField,
  MAX_FIELD_FILES,
  type RecordFile,
  recordFiles,
} from "../records/files";
import type { FixtureRecordService } from "../records/fixture";
import { validateInput, validateValueRules } from "../records/fixture/validation";
import { PIPELINE_FIELD, pipelinesOf } from "../records/pipelines";
import type { TagService } from "../records/tags";
import { assertNotSandbox, type OrgContext, withOrg } from "../tenancy";
import { sameText } from "../text";
import { webAddress } from "../web-tabs/model";
import {
  formFields,
  inputField,
  isEmptyInput,
  isKioskWritable,
  KIOSK_LIMITS,
  type Kiosk,
  type KioskAction,
  type KioskButton,
  type KioskDefinition,
  type KioskElement,
  type KioskElementOf,
  type KioskFunctionInfo,
  type KioskInput,
  type KioskItem,
  type KioskPlace,
  type KioskRecords,
} from "./model";
import { kioskMissing, loadKioskFunctions, moduleFields } from "./setup";
import { kioskOf, placeOf } from "./store";
import { assertKioskPublishable, parseKiosk } from "./validate";
import {
  type KioskFailure,
  type KioskLink,
  type KioskLogEntry,
  type KioskState,
  KioskValues,
  newState,
} from "./values";

export interface KioskFunctionService {
  /** Looks up an allowed function for the organization; null or `enabled: false` is unavailable. */
  get(ctx: OrgContext, id: string): Promise<KioskFunctionInfo | null>;
  /** Lists all allowed functions of the organization, used when validating a test run. */
  list?(ctx: OrgContext): Promise<ReadonlyMap<string, KioskFunctionInfo>>;
  /** Runs or queues the function for the person who runs the kiosk. */
  run(ctx: OrgContext, call: KioskFunctionRun): Promise<KioskFunctionResult>;
}

export interface KioskRunnerOptions {
  /** Throws unless the caller may customize modules; only for test runs. */
  assertManager(ctx: OrgContext): Promise<void>;
  /** Records with the rights of the person who runs the kiosk. */
  records(
    ctx: OrgContext,
  ): Pick<
    FixtureRecordService,
    "get" | "getModule" | "create" | "update" | "changeOwner" | "readAll"
  > &
    Partial<Pick<FixtureRecordService, "atomically" | "convertLead">>;
  tags(ctx: OrgContext): TagService;
  people(ctx: OrgContext): Promise<ReadonlyMap<string, { name: string; email: string }>>;
  webhook: WebhookSender;
  /** Files uploaded by `ctx.userId` for `runId`; defaults to `uploadedKioskFiles`. */
  kioskFiles?(ctx: OrgContext, runId: string, ids: readonly string[]): Promise<RecordFile[]>;
  /** Function runner for kiosk function actions. */
  functions?: KioskFunctionService;
  /** Whether a blueprint transition the person may take now asks for this kiosk. */
  askedByBlueprint(
    ctx: OrgContext,
    record: { module: string; recordId: string },
    kioskId: string,
  ): Promise<boolean>;
  now?: () => Date;
}

const recordRef = z.object({
  module: z.string().min(1).max(100),
  recordId: z.string().min(1).max(100),
});
const startSchema = z.strictObject({
  from: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("place"), id: z.uuid() }),
    z.object({ kind: z.literal("blueprint"), kiosk: z.uuid() }),
    /** The builder's trial of the saved draft. Its actions are real. */
    z.object({ kind: z.literal("test"), kiosk: z.uuid() }),
  ]),
  record: recordRef.nullable().default(null),
  /** Leaves an unfinished run behind instead of asking about it. */
  fresh: z.boolean().default(false),
});
export type StartKioskInput = z.input<typeof startSchema>;

const fieldValue: z.ZodType<FieldValue> = z.json() as never;
const answerSchema = z.strictObject({
  step: z.number().int().min(0),
  /** The button pressed; a form has none. */
  button: z.string().max(64).nullable().default(null),
  values: z.record(z.string().max(100), fieldValue).default({}),
  chosen: z
    .record(z.string().max(64), z.array(z.string().max(100)).max(KIOSK_LIMITS.records))
    .default({}),
});
export type KioskAnswer = z.input<typeof answerSchema>;

export type KioskViewItem =
  | { kind: "text"; id: string; text: string }
  | { kind: "input"; id: string; field: FieldDefinition; value: FieldValue }
  | {
      kind: "details";
      id: string;
      module: string;
      recordId?: string;
      fields: readonly { field: FieldDefinition; value: FieldValue }[];
      /** The record was not created or chosen. */
      empty: boolean;
    }
  | {
      kind: "records";
      id: string;
      label: string;
      module: string;
      choose: KioskRecords["choose"];
      required: boolean;
      columns: readonly FieldDefinition[];
      rows: readonly { id: string; values: readonly FieldValue[] }[];
      chosen: readonly string[];
      /** There are more than the list shows. */
      more: boolean;
    };
export interface KioskRunView {
  id: string;
  step: number;
  kiosk: string;
  test: boolean;
  status: "running" | "waiting" | "finished" | "stopped" | "left";
  page:
    | {
        kind: "screen";
        title: string;
        items: readonly KioskViewItem[];
        buttons: readonly Pick<KioskButton, "id" | "label" | "style">[];
      }
    | {
        kind: "form";
        title: string;
        module: string;
        fields: readonly { field: FieldDefinition; value: FieldValue }[];
      }
    | null;
  /** The round of the innermost loop. */
  round: { number: number; total: number } | null;
  log: readonly KioskLogEntry[];
  links: readonly KioskLink[];
  failure: KioskFailure | null;
}
export interface UnfinishedRun {
  id: string;
  startedAt: string;
}
export type KioskStart = { run: KioskRunView } | { unfinished: UnfinishedRun };

interface Run {
  id: string;
  kioskId: string;
  kiosk: string;
  enabled: boolean;
  test: boolean;
  placeKind: KioskPlace["kind"] | "test" | "blueprint";
  placeId: string;
  record: { module: string; id: string } | null;
  definition: KioskDefinition;
  state: KioskState;
  step: number;
  status: KioskRunView["status"];
  claimedAt: string | null;
}
const runOf = (row: Row): Run => ({
  id: String(row.id),
  kioskId: String(row.kiosk_id),
  kiosk: String(row.kiosk_name),
  enabled: row.enabled === true,
  test: row.test === true,
  placeKind: row.place_kind as Run["placeKind"],
  placeId: String(row.place_id),
  record:
    row.module && row.record_id ? { module: String(row.module), id: String(row.record_id) } : null,
  definition: row.definition as KioskDefinition,
  state: row.state as KioskState,
  step: Number(row.step),
  status: row.status as Run["status"],
  claimedAt: row.claimed_at ? iso(row.claimed_at) : null,
});

/** Longer than any single action takes; a run held longer was cut off. */
const CLAIM_MS = 2 * 60_000;
/** An unfinished run is offered again for a day; the traces of old ones go after three months. */
const RESUME = "1 day";
const KEEP = "90 days";

const kioskOff = (name: string) =>
  new ConflictError(errorText("kioskOff", `The kiosk "${name}" is not switched on.`, { name }));
const failed = (text: ErrorText) => new ConflictError(text);
/** Takes the failure path when one exists; otherwise skips the step with this message. */
class SkipOrFailError extends ConflictError {}

interface ModuleFields {
  module: string;
  fields: readonly FieldDefinition[];
}

/** The error as a run keeps it. Only messages written for people are kept. */
function failureOf(error: unknown, about?: ModuleFields): KioskFailure {
  if (!isAppError(error)) {
    console.error("A kiosk action failed", error);
    return { code: "internal", message: "Something went wrong." };
  }
  const failure: KioskFailure = {
    code: error.code,
    message: error.message,
    ...(error.messageKey ? { key: error.messageKey } : {}),
    ...(error.messageValues ? { values: error.messageValues } : {}),
  };
  if (!(error instanceof ValidationError)) return failure;
  const [first] = Object.entries(error.fieldErrors);
  if (!first) return failure;
  const text = error.fieldErrorTexts?.[first[0]]?.[0];
  return {
    ...failure,
    field: {
      name: first[0],
      module: about?.module ?? "",
      label: about?.fields.find(({ apiName }) => apiName === first[0])?.label ?? first[0],
      message: first[1][0] ?? "",
      ...(text ? { key: text.key, ...(text.values ? { values: text.values } : {}) } : {}),
    },
  };
}

const noteHtml = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => {
      const safe = line.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);
      return `<p>${safe || "<br>"}</p>`;
    })
    .join("");

type Outcome = Pick<KioskLogEntry, "state"> & Partial<KioskState>;

/**
 * Leads people through kiosks. The server holds where a run stands; a browser only answers the
 * page it was given, and the next page is worked out here.
 */
export class KioskRunner {
  constructor(private readonly options: KioskRunnerOptions) {}

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private kioskFiles(
    ctx: OrgContext,
    runId: string,
    ids: readonly string[],
  ): Promise<RecordFile[]> {
    return (this.options.kioskFiles ?? uploadedKioskFiles)(ctx, runId, ids);
  }

  private async inputFieldOf(ctx: OrgContext, item: KioskInput): Promise<FieldDefinition> {
    if (item.type !== "file" || !item.bind) return inputField(item);
    const { fields } = await this.options.records(ctx).getModule(item.bind.module);
    return inputField(item, item.id, () => fields);
  }

  /** Checks that the caller may upload a file for `inputId` on the current screen of `runId`. */
  async fileInputTarget(
    ctx: OrgContext,
    runId: string,
    inputId: string,
  ): Promise<{ image: boolean; maxFiles: number }> {
    const run = await this.load(ctx, runId);
    if (run.status !== "waiting")
      throw new ConflictError(
        errorText("kioskRunGone", "This run is no longer there. Start the kiosk again."),
      );
    if (!run.test) await this.assertOpen(ctx, run);
    const element = this.element(run);
    const item =
      element?.kind === "screen"
        ? element.items.find(
            (candidate): candidate is KioskInput =>
              candidate.kind === "input" &&
              candidate.id === inputId &&
              candidate.type === "file" &&
              !candidate.readOnly,
          )
        : undefined;
    if (!item) throw new ValidationError({ input: ["Name a file input on the current screen."] });
    if (!item.bind) return { image: false, maxFiles: MAX_FIELD_FILES };
    const access = await getAccessSnapshot(ctx);
    const cat = catalogueNameOf(item.bind.module);
    if (!can(access, cat, "create") && !can(access, cat, "edit"))
      throw new ForbiddenError(undefined, "permission_denied");
    const { fields } = await this.options.records(ctx).getModule(item.bind.module);
    const bound = fields.find(({ apiName }) => apiName === item.bind?.field);
    if (!bound || !isFileField(bound) || bound.readOnly)
      throw new ValidationError({ field: ["Name an image or file field."] });
    return {
      image: bound.dataType === "imageupload",
      maxFiles: Math.min(MAX_FIELD_FILES, bound.upload?.maxFiles ?? 1),
    };
  }

  /** Finds a file that belongs to this caller's kiosk run so it can be viewed or downloaded. */
  async findRunFile(ctx: OrgContext, runId: string, fileId: string): Promise<RecordFile | null> {
    const run = await this.load(ctx, runId);
    const [uploaded] = await this.kioskFiles(ctx, run.id, [fileId]);
    if (uploaded) return uploaded;
    for (const value of Object.values(run.state.inputs)) {
      const found = recordFiles(value).find(({ id }) => id === fileId);
      if (found) return found;
    }
    const element = run.status === "waiting" ? this.element(run) : undefined;
    if (element?.kind === "screen") {
      const values = this.values(ctx, run, element.name);
      for (const item of element.items) {
        if (item.kind !== "input" || item.type !== "file" || !item.value) continue;
        const field = await this.inputFieldOf(ctx, item);
        const found = recordFiles(await values.value(item.value, field)).find(
          ({ id }) => id === fileId,
        );
        if (found) return found;
      }
    }
    return null;
  }

  // ---- storage

  private async load(ctx: OrgContext, id: string): Promise<Run> {
    const [row] = isUuid(id)
      ? await withOrg(ctx, async (tx) =>
          rowsOf(
            await tx.execute(sql`SELECT r.*, k.name AS kiosk_name, k.enabled
              FROM kiosk_runs r JOIN kiosks k
                ON k.organization_id = r.organization_id AND k.id = r.kiosk_id
              WHERE r.organization_id = ${ctx.orgId} AND r.id = ${id}
                AND r.user_id = ${ctx.userId}`),
          ),
        )
      : [];
    if (!row)
      throw new NotFoundError(
        errorText("kioskRunGone", "This run is no longer there. Start the kiosk again."),
      );
    return runOf(row);
  }

  /** Changes the run only while it stands where the caller saw it; false when it does not. */
  private async write(ctx: OrgContext, run: Run, from: Run["status"], set: SQL): Promise<boolean> {
    const rows = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`UPDATE kiosk_runs SET ${set}, updated_at = now()
          WHERE organization_id = ${ctx.orgId} AND id = ${run.id} AND step = ${run.step}
            AND status = ${from} RETURNING id`),
      ),
    );
    return rows.length > 0;
  }

  private async keep(ctx: OrgContext, run: Run, state: KioskState): Promise<void> {
    run.state = state;
    const kept = await this.write(
      ctx,
      run,
      "running",
      sql`state = ${JSON.stringify(state)}::jsonb, claimed_at = now()`,
    );
    // Deleted, or given up as cut off: nothing more may happen in its name.
    if (!kept)
      throw new ConflictError(
        errorText("kioskRunGone", "This run is no longer there. Start the kiosk again."),
      );
  }

  // ---- where a run may begin

  private async kiosk(ctx: OrgContext, id: string): Promise<Kiosk> {
    const [row] = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(
          sql`SELECT * FROM kiosks WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
        ),
      ),
    );
    if (!row) throw kioskMissing();
    return kioskOf(row);
  }

  private async place(ctx: OrgContext, id: string): Promise<KioskPlace> {
    const [row] = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(
          sql`SELECT * FROM kiosk_places WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
        ),
      ),
    );
    const place = row && placeOf(row);
    if (!place || place.kind === "button" || !(await this.sees(ctx))(place)) throw kioskMissing();
    return place;
  }

  private async sees(ctx: OrgContext) {
    const { profileId, profileKind } = await getAccessSnapshot(ctx);
    return (place: KioskPlace) =>
      profileKind === "administrator" || place.profileIds.includes(profileId);
  }

  /** The kiosks this person can open from the home page, or from the records of a module. */
  async offered(
    ctx: OrgContext,
    where: { kind: "home" } | { kind: "record"; module: string },
  ): Promise<{ id: string; title: string; description: string }[]> {
    const target = where.kind === "record" ? where.module : "";
    const rows = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT p.*, k.description FROM kiosk_places p JOIN kiosks k
            ON k.organization_id = p.organization_id AND k.id = p.kiosk_id AND k.enabled
          WHERE p.organization_id = ${ctx.orgId} AND p.kind = ${where.kind}
            AND p.target = ${target}
          ORDER BY p.id`),
      ),
    );
    if (!rows.length) return [];
    const sees = await this.sees(ctx);
    return rows
      .filter((row) => sees(placeOf(row)))
      .map((row) => ({
        id: String(row.id),
        title: String(row.title),
        description: String(row.description),
      }));
  }

  async start(ctx: OrgContext, raw: unknown): Promise<KioskStart> {
    const { from, record, fresh } = parse(startSchema, raw);
    if (from.kind === "test") {
      await this.options.assertManager(ctx);
      const kiosk = await this.kiosk(ctx, from.kiosk);
      const definition = parseKiosk(kiosk.draft ?? kiosk.published);
      // A trial of something unfinished would only fail in the middle.
      const hasFunctions = definition.elements.some(
        (element) => element.kind === "action" && element.action.kind === "function",
      );
      const [fields, functions] = await Promise.all([
        moduleFields(this.options.records(ctx), definition, kiosk.module),
        hasFunctions
          ? (this.options.functions?.list?.(ctx) ?? loadKioskFunctions(ctx))
          : Promise.resolve(undefined),
      ]);
      assertKioskPublishable(definition, kiosk.module, fields, functions ? { functions } : {});
      return this.begin(ctx, { ...kiosk, published: definition }, { kind: "test", id: "" }, record);
    }
    if (from.kind === "blueprint") {
      if (!record || !(await this.options.askedByBlueprint(ctx, record, from.kiosk)))
        throw kioskMissing();
      const kiosk = await this.kiosk(ctx, from.kiosk);
      const id = `${record.module}:${record.recordId}`;
      return this.begin(ctx, kiosk, { kind: "blueprint", id }, record, fresh);
    }
    const place = await this.place(ctx, from.id);
    const kiosk = await this.kiosk(ctx, place.kioskId);
    if (place.kind === "record" && record?.module !== place.target) throw kioskMissing();
    const on = place.kind === "record" ? record : null;
    return this.begin(ctx, kiosk, { kind: place.kind, id: place.id }, on, fresh);
  }

  /**
   * For custom buttons: starts the kiosk that `KioskSetup.placeButton` tied to the button. The
   * caller has checked that this person sees the button on this record.
   */
  async startFromButton(
    ctx: OrgContext,
    buttonId: string,
    record: { module: string; recordId: string } | null,
    fresh = false,
  ): Promise<KioskStart> {
    const [row] = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM kiosk_places WHERE organization_id = ${ctx.orgId}
          AND kind = 'button' AND target = ${buttonId}`),
      ),
    );
    if (!row) throw kioskMissing();
    const place = placeOf(row);
    const kiosk = await this.kiosk(ctx, place.kioskId);
    return this.begin(ctx, kiosk, { kind: "button", id: place.id }, record, fresh);
  }

  private async begin(
    ctx: OrgContext,
    kiosk: Kiosk,
    place: { kind: Run["placeKind"]; id: string },
    on: { module: string; recordId: string } | null,
    fresh = true,
  ): Promise<KioskStart> {
    const test = place.kind === "test";
    if (!kiosk.published || (!test && !kiosk.enabled)) throw kioskOff(kiosk.name);
    // A kiosk without a module does not learn where it was opened.
    const record = kiosk.module && on?.module === kiosk.module ? on : null;
    if (kiosk.module) {
      if (!record)
        throw new ValidationError({
          record: [errorText("kioskNeedsRecord", "Choose the record the kiosk opens on.")],
        });
      await this.options.records(ctx).get(record.module, record.recordId);
    }
    const mine = sql`organization_id = ${ctx.orgId} AND user_id = ${ctx.userId}
      AND kiosk_id = ${kiosk.id} AND test = ${test} AND place_kind = ${place.kind}
      AND place_id = ${place.id} AND record_id IS NOT DISTINCT FROM ${record?.recordId ?? null}`;
    if (!fresh) {
      const [open] = await withOrg(ctx, async (tx) =>
        rowsOf(
          await tx.execute(sql`SELECT id, created_at FROM kiosk_runs
            WHERE ${mine} AND status = 'waiting' AND step > 0
              AND updated_at > now() - ${RESUME}::interval
            ORDER BY updated_at DESC LIMIT 1`),
        ),
      );
      if (open) return { unfinished: { id: String(open.id), startedAt: iso(open.created_at) } };
    }
    const state = newState(kiosk.published.start);
    const [row] = await withOrg(ctx, async (tx) => {
      await tx.execute(
        sql`UPDATE kiosk_runs SET status = 'left', updated_at = now()
          WHERE ${mine} AND status = 'waiting'`,
      );
      await tx.execute(sql`DELETE FROM kiosk_runs WHERE organization_id = ${ctx.orgId}
        AND user_id = ${ctx.userId} AND updated_at < now() - ${KEEP}::interval`);
      return rowsOf(
        await tx.execute(sql`INSERT INTO kiosk_runs (organization_id, kiosk_id, user_id, test,
            place_kind, place_id, module, record_id, definition, state, status, claimed_at)
          VALUES (${ctx.orgId}, ${kiosk.id}, ${ctx.userId}, ${test}, ${place.kind}, ${place.id},
            ${record?.module ?? null}, ${record?.recordId ?? null},
            ${JSON.stringify(kiosk.published)}::jsonb, ${JSON.stringify(state)}::jsonb,
            'running', now())
          RETURNING id`),
      );
    });
    const run = await this.load(ctx, String(row?.id));
    await this.drive(ctx, run);
    return { run: await this.show(ctx, run) };
  }

  // ---- answering a page

  async view(ctx: OrgContext, id: string): Promise<KioskRunView> {
    const run = await this.load(ctx, id);
    await this.recover(ctx, run);
    return this.show(ctx, run);
  }

  /** A run somebody works on longer than any action takes was cut off by a restart. */
  private async recover(ctx: OrgContext, run: Run): Promise<void> {
    if (run.status !== "running") return;
    if (this.now().getTime() - Date.parse(run.claimedAt ?? "") < CLAIM_MS) return;
    run.state = {
      ...run.state,
      failure: {
        code: "conflict",
        key: "kioskInterrupted",
        message: "The run was interrupted. Check the last action before you start again.",
      },
    };
    await this.finish(ctx, run, "stopped");
  }

  /**
   * Answers the page the run stands at and goes on to the next one. An answer to another step
   * (a second click, an old window) changes nothing and gets the page that is open now.
   */
  async answer(ctx: OrgContext, id: string, raw: unknown): Promise<KioskRunView> {
    const input = parse(answerSchema, raw);
    const run = await this.load(ctx, id);
    await this.recover(ctx, run);
    if (run.status !== "waiting" || run.step !== input.step) return this.show(ctx, run);
    if (!run.test) await this.assertOpen(ctx, run);
    if (!(await this.write(ctx, run, "waiting", sql`status = 'running', claimed_at = now()`)))
      return this.show(ctx, await this.load(ctx, id));
    run.status = "running";
    try {
      await this.apply(ctx, run, input);
    } catch (error) {
      if (isAppError(error) && ["validation", "busy"].includes(error.code)) {
        // The page stays open with what is wrong in it, or for another try.
        await this.write(ctx, run, "running", sql`status = 'waiting', claimed_at = NULL`);
        throw error;
      }
      this.fail(run, error);
    }
    await this.drive(ctx, run);
    return this.show(ctx, run);
  }

  /** Whoever closes a kiosk on purpose is not asked about the run again. */
  async leave(ctx: OrgContext, id: string): Promise<void> {
    const run = await this.load(ctx, id);
    if (run.status === "waiting") await this.write(ctx, run, "waiting", sql`status = 'left'`);
  }

  /** For blueprints: the kiosks' names, and whether this person finished them since a moment. */
  async finished(
    ctx: OrgContext,
    ids: readonly string[],
    record: { module: string; recordId: string },
    since: string,
  ): Promise<ReadonlyMap<string, { name: string; finished: boolean }>> {
    const rows = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT k.id, k.name, EXISTS (SELECT 1 FROM kiosk_runs r
            WHERE r.organization_id = k.organization_id AND r.kiosk_id = k.id
              AND r.user_id = ${ctx.userId} AND r.place_kind = 'blueprint'
              AND r.place_id = ${`${record.module}:${record.recordId}`}
              AND r.status = 'finished' AND r.created_at >= ${since}::timestamptz) AS finished
          FROM kiosks k WHERE k.organization_id = ${ctx.orgId}
            AND k.id IN (${sql.join(
              ids.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})`),
      ),
    );
    return new Map(
      rows.map((row) => [
        String(row.id),
        { name: String(row.name), finished: row.finished === true },
      ]),
    );
  }

  /** The kiosk may have been switched off, or taken away from this person, since the last page. */
  private async assertOpen(ctx: OrgContext, run: Run): Promise<void> {
    if (!run.enabled) throw kioskOff(run.kiosk);
    if (run.placeKind === "home" || run.placeKind === "record") await this.place(ctx, run.placeId);
  }

  private element(run: Run): KioskElement | undefined {
    return run.definition.elements.find(({ id }) => id === run.state.at);
  }

  private values(ctx: OrgContext, run: Run, element: string): KioskValues {
    return new KioskValues({
      ctx,
      definition: run.definition,
      current: run.record,
      state: run.state,
      service: this.options.records(ctx),
      people: () => this.options.people(ctx),
      now: this.now(),
      element,
    });
  }

  private async apply(
    ctx: OrgContext,
    run: Run,
    input: z.output<typeof answerSchema>,
  ): Promise<void> {
    const element = this.element(run);
    if (element?.kind === "screen") {
      const button = element.buttons.find(({ id }) => id === input.button);
      if (!button) throw new ValidationError({ button: ["button"] });
      const { inputs, lists } = await this.read(ctx, run, element, input);
      run.state = {
        ...run.state,
        inputs: { ...run.state.inputs, ...inputs },
        lists: { ...run.state.lists, ...lists },
        at: button.next,
      };
      return;
    }
    if (element?.kind === "action" && element.action.kind === "form") {
      const { action } = element;
      const service = this.options.records(ctx);
      const known = new Map(
        formFields((await service.getModule(action.module)).fields).map((f) => [f.apiName, f]),
      );
      const foreign = Object.keys(input.values).filter((name) => !known.has(name));
      if (foreign.length)
        throw new ValidationError(Object.fromEntries(foreign.map((name) => [name, ["field"]])));
      const values = this.values(ctx, run, element.name);
      // Values the form does not show still count.
      const given: Record<string, FieldValue> = {};
      for (const { field, value } of action.fields)
        if (!known.has(field))
          given[field] = await values.value(value, await values.definitionOf(action.module, field));
      const record = await service.create(
        action.module,
        { ...given, ...input.values },
        { idempotencyKey: this.key(run, element.id) },
      );
      run.state = {
        ...run.state,
        created: { ...run.state.created, [element.id]: { module: action.module, id: record.id } },
        log: [...run.state.log, { element: element.name, action: "form", state: "done" }],
        at: element.next,
      };
      return;
    }
    throw new ValidationError({ button: ["button"] });
  }

  private key(run: Run, element: string): string {
    return `kiosk:${run.id}:${run.step}:${element}:${run.state.rounds}`;
  }

  /** Checks what was typed and chosen on a screen; the browser's word counts for nothing. */
  private async read(
    ctx: OrgContext,
    run: Run,
    screen: KioskElementOf<"screen">,
    input: z.output<typeof answerSchema>,
  ): Promise<Pick<KioskState, "inputs" | "lists">> {
    const values = this.values(ctx, run, screen.name);
    const inputs: Record<string, FieldValue> = {};
    const fields: FieldDefinition[] = [];
    const lists: Record<string, { module: string; ids: string[] }> = {};
    const errors: Record<string, ErrorText[]> = {};
    const required = () => [errorText("requiredField", "This field is required.")];
    for (const item of screen.items) {
      if (item.kind === "input") {
        const field = await this.inputFieldOf(ctx, item);
        if (item.readOnly) {
          inputs[item.id] = item.value ? await values.value(item.value, field) : null;
          continue;
        }
        if (item.type === "file") {
          const typed = input.values[item.id];
          if (typed === undefined || typed === null || (Array.isArray(typed) && !typed.length)) {
            inputs[item.id] = null;
            if (item.required) errors[item.id] = required();
            continue;
          }
          if (!Array.isArray(typed) || recordFiles(typed).length !== typed.length) {
            errors[item.id] = [errorText("kioskValue", "Invalid field type.")];
            continue;
          }
          const ids = [...new Set(recordFiles(typed).map((file) => file.id))];
          const max = field.upload?.maxFiles ?? MAX_FIELD_FILES;
          if (ids.length > max) {
            errors[item.id] = [
              errorText("fileLimit", `At most ${max} files are possible.`, { max: String(max) }),
            ];
            continue;
          }
          const existing = new Map<string, RecordFile>();
          if (item.value)
            for (const file of recordFiles(await values.value(item.value, field)))
              existing.set(file.id, file);
          if (!run.state.loops.length)
            for (const file of recordFiles(run.state.inputs[item.id])) existing.set(file.id, file);
          const uploaded = await this.kioskFiles(ctx, run.id, ids);
          const known = new Map<string, RecordFile>([
            ...existing,
            ...uploaded.map((file) => [file.id, file] as const),
          ]);
          const resolved: RecordFile[] = [];
          let problem: ErrorText | undefined;
          for (const id of ids) {
            const file = known.get(id);
            if (!file) {
              problem = errorText(
                "kioskFileGone",
                "This file does not belong to this run or no longer exists. Upload it again.",
              );
              break;
            }
            if (field.dataType === "imageupload" && !IMAGE_TYPES.includes(file.type)) {
              problem = errorText("imageOnly", "Choose a JPG, PNG or GIF image.");
              break;
            }
            resolved.push({ id: file.id, name: file.name, size: file.size, type: file.type });
          }
          if (problem) errors[item.id] = [problem];
          else inputs[item.id] = resolved.length ? (resolved as FieldValue) : null;
          continue;
        }
        fields.push(field);
        const typed = input.values[item.id];
        inputs[item.id] =
          typed === undefined || isEmptyInput(typed)
            ? null
            : typeof typed === "string" && item.type !== "textarea"
              ? typed.trim()
              : typed;
        // An unticked box is an answer, but not the one a required box asks for.
        if (item.type === "boolean") {
          inputs[item.id] = typed === true;
          if (item.required && typed !== true) errors[item.id] = required();
        }
        if (item.type === "ownerlookup" && inputs[item.id] !== null) {
          const people = await this.options.people(ctx);
          if (!people.has(String(inputs[item.id])))
            errors[item.id] = [errorText("kioskPerson", "Choose a member of the organization.")];
        }
      }
      if (item.kind === "records") {
        const { rows } = await this.find(ctx, item, values);
        const known = rows.map(({ id }) => id);
        const chosen = [...new Set(input.chosen[item.id] ?? [])];
        if (item.choose === "none") {
          lists[item.id] = { module: item.module, ids: known };
          continue;
        }
        if (chosen.some((id) => !known.includes(id)))
          errors[item.id] = [
            errorText("kioskListChanged", "The list has changed. Choose again from the new one."),
          ];
        else if (item.required && !chosen.length) errors[item.id] = required();
        else if (item.choose === "one" && chosen.length > 1)
          errors[item.id] = [errorText("kioskChooseOne", "Choose one record only.")];
        lists[item.id] = { module: item.module, ids: chosen };
      }
    }
    const typed = Object.fromEntries(
      fields.map(({ apiName }) => [apiName, inputs[apiName] ?? null]),
    );
    const gather = (check: () => void) => {
      try {
        check();
      } catch (error) {
        if (!(error instanceof ValidationError)) throw error;
        for (const [name, reasons] of Object.entries(error.fieldErrors))
          errors[name] ??= reasons.map(
            (reason, index) =>
              error.fieldErrorTexts?.[name]?.[index] ?? errorText("kioskValue", reason),
          );
      }
    };
    gather(() => validateInput(typed, false, fields, new Set()));
    gather(() => validateValueRules(typed, fields));
    if (Object.keys(errors).length) throw new ValidationError(errors);
    return { inputs, lists };
  }

  /** The records of a list as this person sees them now. */
  private async find(
    ctx: OrgContext,
    item: KioskRecords,
    values: KioskValues,
  ): Promise<{
    columns: FieldDefinition[];
    rows: readonly Pick<RecordData, "id" | "fields">[];
    more: boolean;
  }> {
    const filters = await values.criteria(item.criteria as never);
    for (const row of item.criteria?.rows ?? []) await values.definitionOf(item.module, row.field);
    const columns: FieldDefinition[] = [];
    for (const name of item.columns) columns.push(await values.definitionOf(item.module, name));
    const found = await this.options.records(ctx).readAll(item.module, {
      ...(filters ? { filters } : {}),
      fields: item.columns,
    });
    return {
      columns,
      rows: found.slice(0, KIOSK_LIMITS.records),
      more: found.length > KIOSK_LIMITS.records,
    };
  }

  // ---- going on by itself

  private fail(run: Run, error: unknown): void {
    run.state = { ...run.state, failure: failureOf(error) };
  }

  /** Goes from element to element until a page needs an answer or the kiosk ends. */
  private async drive(ctx: OrgContext, run: Run): Promise<void> {
    while (!run.state.failure) {
      const element = this.element(run);
      if (!element) {
        if (run.state.at !== null)
          this.fail(run, failed(errorText("kioskBroken", "This kiosk leads to a missing step.")));
        break;
      }
      try {
        if (element.kind === "screen") return await this.wait(ctx, run);
        if (element.kind === "decision") await this.decide(ctx, run, element);
        else if (element.kind === "loop") await this.loop(ctx, run, element);
        else if (await this.act(ctx, run, element)) return await this.wait(ctx, run);
      } catch (error) {
        this.fail(run, error);
      }
    }
    await this.finish(ctx, run, run.state.failure ? "stopped" : "finished");
  }

  private async wait(ctx: OrgContext, run: Run): Promise<void> {
    await this.settle(ctx, run, "waiting");
  }

  private finish(ctx: OrgContext, run: Run, status: "finished" | "stopped"): Promise<void> {
    return this.settle(ctx, run, status);
  }

  private async settle(ctx: OrgContext, run: Run, status: Run["status"]): Promise<void> {
    const kept = await this.write(
      ctx,
      run,
      "running",
      sql`state = ${JSON.stringify(run.state)}::jsonb, status = ${status}, step = step + 1,
        claimed_at = NULL`,
    );
    if (!kept)
      throw new ConflictError(
        errorText("kioskRunGone", "This run is no longer there. Start the kiosk again."),
      );
    run.status = status;
    run.step += 1;
  }

  private async decide(
    ctx: OrgContext,
    run: Run,
    element: KioskElementOf<"decision">,
  ): Promise<void> {
    const values = this.values(ctx, run, element.name);
    for (const branch of element.branches)
      if (branch.criteria && (await values.meets(branch.criteria as never))) {
        run.state = { ...run.state, at: branch.next };
        return;
      }
    run.state = { ...run.state, at: element.otherwise };
  }

  /** Begins a loop, or a further round of it when a line led back. */
  private async loop(ctx: OrgContext, run: Run, element: KioskElementOf<"loop">): Promise<void> {
    const { state } = run;
    const at = state.loops.findIndex(({ id }) => id === element.id);
    let entry = state.loops[at];
    if (!entry) {
      const { times } = element;
      if (times.kind === "records") {
        const records = state.lists[times.item] ?? { module: "", ids: [] };
        entry = { id: element.id, round: 0, total: records.ids.length, records };
      } else {
        const count =
          times.kind === "fixed"
            ? times.count
            : Number((await this.values(ctx, run, element.name).refer(times.ref)).value ?? 0);
        entry = { id: element.id, round: 0, total: Math.max(0, Math.floor(count) || 0) };
      }
    }
    const around = at < 0 ? state.loops : state.loops.slice(0, at);
    if (entry.round >= entry.total) {
      run.state = { ...state, loops: around, at: element.next };
      return;
    }
    if (state.rounds >= KIOSK_LIMITS.rounds)
      throw failed(
        errorText(
          "kioskRounds",
          `The loops of this kiosk went through ${KIOSK_LIMITS.rounds} rounds, the most a run may have.`,
          { max: KIOSK_LIMITS.rounds },
        ),
      );
    run.state = {
      ...state,
      loops: [...around, { ...entry, round: entry.round + 1 }],
      rounds: state.rounds + 1,
      at: element.body,
    };
  }

  /** Does an action once; true when it needs the person to fill in a form first. */
  private async act(
    ctx: OrgContext,
    run: Run,
    element: KioskElementOf<"action">,
  ): Promise<boolean> {
    const { action } = element;
    const entry = { element: element.name, action: action.kind };
    const log = run.state.log;
    if (
      (action.kind === "create" || action.kind === "form") &&
      !(await this.creates(ctx, action))
    ) {
      run.state = {
        ...run.state,
        log: [...log, { ...entry, state: "skipped" }],
        at: element.next,
      };
      return false;
    }
    if (action.kind === "form") return true;
    // Stored first: if the process dies now, the run says that nobody knows.
    await this.keep(ctx, run, { ...run.state, log: [...log, { ...entry, state: "started" }] });
    let about: ModuleFields | undefined;
    try {
      const { state, ...changes } = await this.perform(ctx, run, element, (fields) => {
        about = fields;
      });
      run.state = {
        ...run.state,
        ...changes,
        log: [...log, { ...entry, state }],
        at: element.next,
      };
    } catch (error) {
      const failure = failureOf(error, about);
      if (error instanceof SkipOrFailError && !element.failure) {
        run.state = {
          ...run.state,
          log: [...log, { ...entry, state: "skipped", failure }],
          at: element.next,
        };
      } else {
        run.state = {
          ...run.state,
          log: [...log, { ...entry, state: "failed", failure }],
          ...(element.failure ? { at: element.failure.next } : { failure }),
        };
      }
    }
    await this.keep(ctx, run, run.state);
    return false;
  }

  private async creates(
    ctx: OrgContext,
    { module }: Extract<KioskAction, { kind: "create" | "form" }>,
  ): Promise<boolean> {
    return can(await getAccessSnapshot(ctx), catalogueNameOf(module), "create");
  }

  private async perform(
    ctx: OrgContext,
    run: Run,
    element: KioskElementOf<"action">,
    about: (fields: ModuleFields) => void,
  ): Promise<Outcome> {
    const { action } = element;
    const service = this.options.records(ctx);
    const values = this.values(ctx, run, element.name);
    const several = <T>(work: () => Promise<T>) =>
      service.atomically ? service.atomically(work) : work();
    const target = (ref: string) => {
      const found = values.targets(ref);
      return found?.ids.length ? found : null;
    };
    const setFields = async (
      module: string,
      set: Extract<KioskAction, { kind: "update" | "create" }>["fields"],
    ): Promise<RecordInput> => {
      about({ module, fields: (await service.getModule(module)).fields });
      const input: Record<string, FieldValue> = {};
      for (const { field, value } of set) {
        const to = await values.definitionOf(module, field);
        // A field that became read-only for this person says so when it is written.
        if (!isKioskWritable(to) && !to.readOnly)
          throw failed(
            errorText(
              "kioskFieldGone",
              `"${element.name}" uses the field "${field}", which was deleted or is hidden from you.`,
              { element: element.name, field: to.label },
            ),
          );
        const val = await values.value(value, to);
        if (isFileField(to) && value.kind === "ref" && value.ref.startsWith("input.")) {
          const files = recordFiles(val);
          if (files.length) {
            const inputId = value.ref.slice(6);
            const screenInput = run.definition.elements
              .flatMap((el) => (el.kind === "screen" ? el.items : []))
              .find((item): item is KioskInput => item.kind === "input" && item.id === inputId);
            const prefilled = new Map<string, RecordFile>();
            if (screenInput?.value)
              for (const file of recordFiles(
                await values.value(screenInput.value, await this.inputFieldOf(ctx, screenInput)),
              ))
                prefilled.set(file.id, file);
            const uploaded = await this.kioskFiles(
              ctx,
              run.id,
              files.map((file) => file.id),
            );
            const allowed = new Map<string, RecordFile>([
              ...prefilled,
              ...uploaded.map((file) => [file.id, file] as const),
            ]);
            const checked: RecordFile[] = [];
            for (const file of files) {
              const found = allowed.get(file.id);
              if (!found)
                throw new ValidationError({
                  [field]: [
                    errorText(
                      "kioskFileGone",
                      "This file does not belong to this run or no longer exists. Upload it again.",
                    ),
                  ],
                });
              if (to.dataType === "imageupload" && !IMAGE_TYPES.includes(found.type))
                throw new ValidationError({
                  [field]: [errorText("imageOnly", "Choose a JPG, PNG or GIF image.")],
                });
              checked.push({ id: found.id, name: found.name, size: found.size, type: found.type });
            }
            input[field] = checked as FieldValue;
            continue;
          }
        }
        input[field] = val;
      }
      return input;
    };
    switch (action.kind) {
      case "update": {
        const on = target(action.target);
        if (!on) return { state: "skipped" };
        const input = await setFields(on.module, action.fields);
        await several(async () => {
          for (const id of on.ids) await service.update(on.module, id, input);
        });
        return { state: "done" };
      }
      case "owner": {
        const on = target(action.target);
        const owner =
          action.to.kind === "ref"
            ? (await values.refer(action.to.ref)).value
            : action.to.kind === "fixed"
              ? action.to.value
              : null;
        if (!on || typeof owner !== "string" || !owner) return { state: "skipped" };
        await service.changeOwner(on.module, on.ids, owner);
        return { state: "done" };
      }
      case "add_tags":
      case "remove_tags": {
        const on = target(action.target);
        if (!on) return { state: "skipped" };
        const tags = this.options.tags(ctx);
        const known = new Map(
          (await tags.listTags(on.module)).map((tag) => [tag.name.toLocaleLowerCase(), tag.id]),
        );
        const ids: string[] = [];
        for (const name of action.tags) {
          const id = known.get(name.toLocaleLowerCase());
          if (id) ids.push(id);
          else if (action.kind === "add_tags")
            ids.push((await tags.createTag(on.module, { name })).id);
        }
        if (!ids.length) return { state: "skipped" };
        await several(async () => {
          for (const id of on.ids)
            if (action.kind === "add_tags") await tags.addTags(on.module, id, ids);
            else await tags.removeTags(on.module, id, ids);
        });
        return { state: "done" };
      }
      case "note": {
        const on = target(action.target);
        if (!on) return { state: "skipped" };
        const title = (await values.text(action.title)).slice(0, 120);
        const text = noteHtml(await values.text(action.text));
        await several(async () => {
          for (const id of on.ids)
            await service.create(
              "Notes",
              { Parent_Id: { module: on.module, id }, Note_Title: title, Note_Content: text },
              { idempotencyKey: `${this.key(run, element.id)}:${id}` },
            );
        });
        return { state: "done" };
      }
      case "create": {
        const input = await setFields(action.module, action.fields);
        const record = await service.create(
          action.module,
          { ...input, ...(action.parent ? values.parent(action.parent) : {}) },
          { idempotencyKey: this.key(run, element.id) },
        );
        return {
          state: "done",
          created: { ...run.state.created, [element.id]: { module: action.module, id: record.id } },
        };
      }
      case "webhook":
        return this.call(ctx, run, element, action);
      case "function":
        return this.runFunction(ctx, run, element, action);
      case "convert":
        return this.convertLead(ctx, run, element, action, about);
      case "open_record": {
        const on = target(action.target);
        const [id] = on?.ids ?? [];
        if (!on || !id) return { state: "skipped" };
        await values.record(on.module, id);
        return {
          state: "done",
          links: [
            ...run.state.links,
            { kind: "record", module: on.module, id, label: element.name },
          ],
        };
      }
      case "open_link": {
        const url = await throughChannel("external", () =>
          this.values(ctx, run, element.name).text(action.url, encodeURIComponent),
        );
        if (!webAddress(url))
          throw failed(errorText("kioskLink", "The link is not a web address."));
        return {
          state: "done",
          links: [
            ...run.state.links,
            { kind: "link", url, label: await values.text(action.label) },
          ],
        };
      }
      default:
        throw new Error("The form waits for the person.");
    }
  }

  private async call(
    ctx: OrgContext,
    run: Run,
    element: KioskElement,
    action: Extract<KioskAction, { kind: "webhook" }>,
  ): Promise<Outcome> {
    const [settings] = await withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT webhooks_enabled FROM automation_settings
          WHERE organization_id = ${ctx.orgId}`),
      ),
    );
    if (settings?.webhooks_enabled !== true)
      throw failed(
        errorText(
          "kioskWebhookOff",
          "Nothing was sent: an administrator has to allow webhooks in the workflow rules first.",
        ),
      );
    await assertNotSandbox(ctx.orgId);
    const sent = await throughChannel("external", async () => {
      // Read anew: what the person sees may not all go to another program.
      const outgoing = this.values(ctx, run, element.name);
      const found: Record<string, FieldValue> = {};
      for (const ref of action.values) found[ref] = (await outgoing.refer(ref)).value;
      return found;
    });
    try {
      const { status } = await this.options.webhook({
        method: action.method,
        url: action.url,
        payload: {
          kiosk: run.kiosk,
          ...(run.record ? { module: run.record.module, id: run.record.id } : {}),
          ...sent,
        },
      });
      if (status >= 200 && status < 300) return { state: "done" };
      throw failed(errorText("kioskWebhookStatus", `The server answered ${status}.`, { status }));
    } catch (error) {
      if (isAppError(error)) throw error;
      throw failed(
        error instanceof BlockedAddressError
          ? errorText("kioskWebhookBlocked", "The webhook's address is on an internal network.")
          : errorText("kioskWebhookSilent", "The webhook's server did not answer in time."),
      );
    }
  }

  private async runFunction(
    ctx: OrgContext,
    run: Run,
    element: KioskElementOf<"action">,
    action: Extract<KioskAction, { kind: "function" }>,
  ): Promise<Outcome> {
    const functions = this.options.functions;
    const fn = functions ? await functions.get(ctx, action.functionId) : null;
    if (!fn || fn.enabled === false)
      throw failed(
        errorText(
          "kioskFunctionGone",
          "This function was deleted, disabled, or cannot be started from a kiosk.",
        ),
      );
    const values = this.values(ctx, run, element.name);
    const mapped: Record<string, unknown> = {};
    for (const { name, from } of action.arguments) {
      const def = fn.arguments.find((candidate) => candidate.name === name);
      if (!def) continue;
      if (from.kind === "value") mapped[name] = from.value;
      else if (from.kind === "record") {
        const on = values.targets(from.target);
        const [id] = on?.ids ?? [];
        if (on && id) await values.record(on.module, id);
        mapped[name] = on && id ? { module: on.module, id } : null;
      } else {
        const raw = await values.rawRefer(from.ref);
        mapped[name] = toArgument(def.type, raw);
      }
    }
    let outcome: KioskFunctionResult;
    try {
      outcome = await (functions as KioskFunctionService).run(ctx, {
        functionId: action.functionId,
        ...(run.record ? { record: { module: run.record.module, id: run.record.id } } : {}),
        values: mapped,
        wait: action.wait,
        stepKey: this.key(run, element.id),
        timeoutMs: FUNCTION_LIMITS.totalMs,
      });
    } catch (error) {
      if (isAppError(error) && error.code === "not_found")
        throw failed(
          errorText(
            "kioskFunctionGone",
            "This function was deleted, disabled, or cannot be started from a kiosk.",
          ),
        );
      throw error;
    }
    if (!action.wait || outcome.queued) return { state: "done" };
    if (!outcome.ok) {
      if (outcome.reason === "time_limit")
        throw failed(errorText("kioskFunctionTimeout", "The function did not finish in time."));
      if (outcome.refusal) throw new ConflictError(outcome.refusal);
      throw failed(errorText("kioskFunctionFailed", "The function failed."));
    }
    return {
      state: "done",
      functions: { ...run.state.functions, [element.id]: outcome.result ?? null },
    };
  }

  private async convertLead(
    ctx: OrgContext,
    run: Run,
    element: KioskElementOf<"action">,
    action: Extract<KioskAction, { kind: "convert" }>,
    about: (fields: ModuleFields) => void,
  ): Promise<Outcome> {
    const service = this.options.records(ctx);
    const values = this.values(ctx, run, element.name);
    const on = values.targets(action.target);
    const [leadId] = on?.ids ?? [];
    if (!on || !leadId || on.module !== "Leads") return { state: "skipped" };
    if (!service.convertLead)
      throw failed(
        errorText("kioskNoConvertRight", "You do not have permission to convert leads."),
      );
    const access = await getAccessSnapshot(ctx);
    const mayConvert =
      access.profileKind === "administrator" || access.permissions.tools.convert.includes("Leads");
    if (!mayConvert)
      throw new SkipOrFailError(
        errorText("kioskNoConvertRight", "You do not have permission to convert leads."),
      );
    const lead = await values.record("Leads", leadId);
    if (lead.fields.Converted__s === true)
      throw new SkipOrFailError(errorText("kioskLeadConverted", "This lead is already converted."));

    // Match existing Accounts and Contacts using the same rules as Mass Convert / Convert Lead.
    const textOf = (value: unknown) => (typeof value === "string" ? value.trim() : "");
    const company = textOf(lead.fields.Company);
    const rawEmail = textOf(lead.fields.Email);
    const email = isMaskText(rawEmail) ? "" : rawEmail;
    let contactMatches: RecordData[] = [];
    if (email) {
      try {
        const contactsMeta = await service.getModule("Contacts");
        const emailField = contactsMeta.fields.find(({ apiName }) => apiName === "Email");
        if (!isClosed(emailField)) {
          const found = await service.readAll("Contacts", {
            filters: { field: "Email", comparator: "contains", value: email },
            fields: ["Email", "Account_Name"],
          });
          contactMatches = found.filter((row) => sameText(textOf(row.fields.Email), email));
        }
      } catch (error) {
        if (isAppError(error) && error.code === "permission_denied")
          throw new SkipOrFailError(
            errorText("kioskNoConvertRight", "You do not have permission to convert leads."),
          );
        throw error;
      }
    }
    if (contactMatches.length > 1)
      throw failed(
        errorText(
          "kioskConvertChoice",
          "Multiple matching accounts or contacts exist for this lead; convert it directly to choose.",
        ),
      );
    const matchedContact = contactMatches[0];
    const contactAccount =
      matchedContact?.fields.Account_Name &&
      typeof matchedContact.fields.Account_Name === "object" &&
      "id" in matchedContact.fields.Account_Name
        ? (matchedContact.fields.Account_Name as ModuleRecordReference)
        : null;

    let accountId: string | null = contactAccount?.id ?? null;
    if (!accountId && company) {
      try {
        const found = await service.readAll("Accounts", {
          filters: { field: "Account_Name", comparator: "contains", value: company },
          fields: ["Account_Name"],
        });
        const matchedAccounts = found.filter((row) =>
          sameText(textOf(row.fields.Account_Name), company),
        );
        if (matchedAccounts.length > 1)
          throw failed(
            errorText(
              "kioskConvertChoice",
              "Multiple matching accounts or contacts exist for this lead; convert it directly to choose.",
            ),
          );
        accountId = matchedAccounts[0]?.id ?? null;
      } catch (error) {
        if (isAppError(error) && error.code === "permission_denied")
          throw new SkipOrFailError(
            errorText("kioskNoConvertRight", "You do not have permission to convert leads."),
          );
        throw error;
      }
    }

    let ownerInput: Record<string, FieldValue> = {};
    if (action.owner) {
      const owner =
        action.owner.kind === "ref"
          ? (await values.refer(action.owner.ref)).value
          : action.owner.kind === "fixed"
            ? action.owner.value
            : null;
      if (typeof owner === "string" && owner) ownerInput = { Owner: owner };
    }

    let dealCreate: Record<string, FieldValue> | undefined;
    if (action.deal) {
      const dealsMeta = await service.getModule("Deals");
      about({ module: "Deals", fields: dealsMeta.fields });
      const dealName = await values.value(
        action.deal.fields.Deal_Name,
        await values.definitionOf("Deals", "Deal_Name"),
      );
      const closingDate = await values.value(
        action.deal.fields.Closing_Date,
        await values.definitionOf("Deals", "Closing_Date"),
      );
      const stage = await values.value(
        action.deal.fields.Stage,
        await values.definitionOf("Deals", "Stage"),
      );
      const allPipelines = pipelinesOf(dealsMeta);
      let pipelineValue: FieldValue | undefined;
      if (action.deal.fields.Pipeline) {
        pipelineValue = await values.value(
          action.deal.fields.Pipeline,
          await values.definitionOf("Deals", PIPELINE_FIELD),
        );
      } else if (allPipelines.length) {
        const chosen = allPipelines.find(({ isDefault }) => isDefault) ?? allPipelines[0];
        if (chosen) pipelineValue = chosen.value;
      }
      dealCreate = {
        ...ownerInput,
        Deal_Name: dealName,
        Closing_Date: closingDate,
        Stage: stage,
        ...(pipelineValue !== undefined && pipelineValue !== null
          ? { [PIPELINE_FIELD]: pipelineValue }
          : {}),
      };
    }

    const convertInput: ConvertLeadInput = {
      ...(accountId
        ? { account: { reuseId: accountId } }
        : company
          ? { account: { create: ownerInput } }
          : {}),
      contact: matchedContact ? { reuseId: matchedContact.id } : { create: ownerInput },
      ...(dealCreate ? { deal: { create: dealCreate } } : {}),
    };
    let result: Awaited<ReturnType<NonNullable<typeof service.convertLead>>>;
    try {
      result = await service.convertLead(leadId, convertInput);
    } catch (error) {
      if (isAppError(error) && error.code === "permission_denied")
        throw new SkipOrFailError(
          errorText("kioskNoConvertRight", "You do not have permission to convert leads."),
        );
      if (error instanceof ValidationError && error.fieldErrors.Converted__s?.length)
        throw new SkipOrFailError(
          errorText("kioskLeadConverted", "This lead is already converted."),
        );
      throw error;
    }
    const created: Record<string, { module: string; id: string }> = { ...run.state.created };
    if (result.contactId)
      created[`${element.id}_contact`] = { module: "Contacts", id: result.contactId };
    if (result.accountId)
      created[`${element.id}_account`] = { module: "Accounts", id: result.accountId };
    if (result.dealId) created[`${element.id}_deal`] = { module: "Deals", id: result.dealId };
    return { state: "done", created };
  }

  // ---- what the person sees

  private async show(ctx: OrgContext, run: Run): Promise<KioskRunView> {
    const element = run.status === "waiting" ? this.element(run) : undefined;
    const loop = run.state.loops.at(-1);
    const view = {
      id: run.id,
      step: run.step,
      kiosk: run.kiosk,
      test: run.test,
      status: run.status,
      page: null,
      round: loop && element ? { number: loop.round, total: loop.total } : null,
      log: run.state.log,
      links: run.state.links,
      failure: run.state.failure,
    };
    if (!element) return view;
    try {
      return { ...view, page: await this.page(ctx, run, element) };
    } catch (error) {
      // The page cannot be shown any more, so the run ends here and says why.
      if (!isAppError(error)) throw error;
      run.state = { ...run.state, failure: failureOf(error) };
      if (
        !(await this.write(
          ctx,
          run,
          "waiting",
          sql`state = ${JSON.stringify(run.state)}::jsonb, status = 'stopped', step = step + 1`,
        ))
      )
        return this.show(ctx, await this.load(ctx, run.id));
      return { ...view, status: "stopped", step: run.step + 1, failure: run.state.failure };
    }
  }

  private async page(
    ctx: OrgContext,
    run: Run,
    element: KioskElement,
  ): Promise<KioskRunView["page"]> {
    const values = this.values(ctx, run, element.name);
    if (element.kind === "screen") {
      const items: KioskViewItem[] = [];
      for (const item of element.items) items.push(await this.item(ctx, run, item, values));
      return {
        kind: "screen",
        title: element.name,
        items,
        buttons: element.buttons.map(({ id, label, style }) => ({ id, label, style })),
      };
    }
    if (element.kind !== "action" || element.action.kind !== "form") return null;
    const { module, fields: set } = element.action;
    const fields: { field: FieldDefinition; value: FieldValue }[] = [];
    for (const field of formFields((await this.options.records(ctx).getModule(module)).fields)) {
      const given = set.find((item) => item.field === field.apiName);
      fields.push({
        field,
        value: given ? await values.value(given.value, field) : (field.defaultValue ?? null),
      });
    }
    return { kind: "form", title: element.name, module, fields };
  }

  private async item(
    ctx: OrgContext,
    run: Run,
    item: KioskItem,
    values: KioskValues,
  ): Promise<KioskViewItem> {
    switch (item.kind) {
      case "text":
        return { kind: "text", id: item.id, text: await values.text(item.text) };
      case "input": {
        const field = await this.inputFieldOf(ctx, item);
        const typed = run.state.inputs[item.id];
        // In a further round the screen is new; outside of loops it keeps what was typed.
        const value =
          typed !== undefined && !item.readOnly && !run.state.loops.length
            ? typed
            : item.value
              ? await values.value(item.value, field)
              : null;
        return { kind: "input", id: item.id, field, value };
      }
      case "details": {
        const target = values.targets(item.of);
        const [id] = target?.ids ?? [];
        if (!target || !id)
          return { kind: "details", id: item.id, module: "", fields: [], empty: true };
        const record = await values.record(target.module, id);
        const fields: { field: FieldDefinition; value: FieldValue }[] = [];
        for (const name of item.fields) {
          const field = await values.definitionOf(target.module, name);
          fields.push({ field, value: coverValue(field, record.fields[name] ?? null) });
        }
        return {
          kind: "details",
          id: item.id,
          module: target.module,
          recordId: id,
          fields,
          empty: false,
        };
      }
      case "records": {
        const { columns, rows, more } = await this.find(ctx, item, values);
        return {
          kind: "records",
          id: item.id,
          label: item.label,
          module: item.module,
          choose: item.choose,
          required: item.required,
          columns,
          rows: rows.map((row) => ({
            id: row.id,
            values: columns.map((field) => coverValue(field, row.fields[field.apiName] ?? null)),
          })),
          chosen: [],
          more,
        };
      }
    }
  }
}
