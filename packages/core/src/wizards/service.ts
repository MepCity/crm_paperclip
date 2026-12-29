import { isDeepStrictEqual } from "node:util";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { can, catalogueNameOf, getAccessSnapshot } from "../access";
import { assertSetupOpen, openSetups } from "../access/team-setup";
import type { RuleAction } from "../automation/model";
import { lockWidgetPlaces, widgetChoices } from "../client-code/widget-places";
import { checkFunction } from "../custom-actions/arguments";
import {
  ConflictError,
  errorText,
  type FieldErrorInput,
  NotFoundError,
  parseInput,
  ValidationError,
} from "../errors";
import { type ButtonResult, isFunctionAdmin } from "../functions";
import { parseQuery } from "../queries/language";
import type { RecordData, RecordInput, RecordService } from "../records/contract";
import { layoutState } from "../records/layout-rules";
import { isBlankRow, subformRows } from "../records/subform";
import { isEmptyValue } from "../records/validation-rules";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { assertUsable, goneFields, parseWizard, type WizardForm } from "./check";
import {
  buttonState,
  type WizardReader,
  wayFields,
  wayTo,
  wizardReadableValues,
  wizardState,
} from "./flow";
import {
  screenItems,
  WIZARD_LIMITS,
  type Wizard,
  type WizardButton,
  type WizardDefinition,
  type WizardFunction,
  type WizardInput,
  wizardPath,
} from "./model";

export interface WizardServiceOptions {
  /** Throws for a person who may not customize modules. */
  assertManager(ctx: OrgContext): Promise<void>;
  /** The form of a module as this person sees it. */
  form(ctx: OrgContext, module: string): Promise<WizardForm>;
  profileId(ctx: OrgContext): Promise<string>;
  /** The record service of the acting person, with all checks of the normal form. */
  records(ctx: OrgContext): RecordService;
  /** Starts what follows a save. `key` is the same for the same save. */
  follow(
    ctx: OrgContext,
    save: {
      key: string;
      wizard: Pick<Wizard, "id" | "name" | "module">;
      record: RecordData;
      actions: readonly RuleAction[];
    },
  ): Promise<void>;
  runFunction?(
    ctx: OrgContext,
    module: string,
    call: WizardFunction,
    target: { id: string | null; fields: RecordData["fields"] },
  ): Promise<ButtonResult>;
  now?: () => Date;
  /** How long a second press of the button waits for the first one, in milliseconds. */
  patience?: number;
}

/** A wizard in the list of the settings. */
export interface WizardRow extends Wizard {
  /** Half-filled forms of all people; only their number is told. */
  drafts: number;
  /** Fields that the module or its layout no longer has. */
  gone: string[];
  layoutGone: boolean;
}
export interface WizardProfile {
  id: string;
  name: string;
}
/** A half-filled form; only its writer ever gets it. */
export interface WizardDraft {
  id: string;
  wizardId: string;
  recordId: string | null;
  screenId: string;
  values: RecordInput;
  updatedAt: string;
}
export interface WizardDraftRow extends Omit<WizardDraft, "values"> {
  wizardName: string;
  /** The screen it stopped at; null when the wizard no longer has it. */
  screenName: string | null;
  /** What was entered so far, for the name in the list. */
  values: RecordInput;
  /** False when the wizard is not offered to its writer any more. */
  available: boolean;
}
export interface WizardSubmission {
  /** Made by the browser once per form, so that a double click is one record. */
  token: string;
  buttonId: string;
  /** The record being edited; null makes a new one. */
  recordId: string | null;
  values: RecordInput;
}

const uuid = z.uuid();
const MAX_DRAFTS = 100;
const MAX_DRAFT_LENGTH = 1_000_000;

const missing = () =>
  new NotFoundError(errorText("wizardMissing", "This wizard no longer exists."));
const stale = () =>
  new ConflictError(
    errorText("wizardStale", "Somebody else changed this wizard. Reload the page."),
  );
const draftMissing = () =>
  new NotFoundError(errorText("wizardDraftMissing", "This draft no longer exists."));
const isTaken = (error: unknown) => {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
};
const iso = (value: unknown) => new Date(value as string).toISOString();
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

type Row = Record<string, unknown>;
const wizardOf = (row: Row): Wizard => ({
  id: String(row.id),
  name: String(row.name),
  module: row.module as Wizard["module"],
  layoutId: String(row.layout_id),
  enabled: row.enabled === true,
  profiles: row.profiles as string[],
  definition: row.definition as WizardDefinition,
  revision: Number(row.revision),
  createdBy: String(row.created_by),
  createdAt: iso(row.created_at),
  updatedBy: String(row.updated_by),
  updatedAt: iso(row.updated_at),
});
const allows = (wizard: Pick<Wizard, "profiles">, profileId: string) =>
  !wizard.profiles.length || wizard.profiles.includes(profileId);

/**
 * The drafts of this person in one module. Beside the service, because a list asks this each time
 * it opens and needs none of the forms the service works with.
 */
export async function wizardDrafts(
  ctx: OrgContext,
  module: string,
  profileId: string,
): Promise<WizardDraftRow[]> {
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute(sql`SELECT d.*, w.name, w.enabled, w.profiles, w.definition
      FROM wizard_drafts d JOIN wizards w
        ON w.organization_id = d.organization_id AND w.id = d.wizard_id
      WHERE d.organization_id = ${ctx.orgId} AND d.user_id = ${ctx.userId}
        AND w.module = ${module}
      ORDER BY d.updated_at DESC, d.id`),
  );
  return rows.map((row) => ({
    ...draftOf(row),
    wizardName: String(row.name),
    screenName:
      (row.definition as WizardDefinition).screens.find(({ id }) => id === row.screen_id)?.name ??
      null,
    available: row.enabled === true && allows({ profiles: row.profiles as string[] }, profileId),
  }));
}

/** Wizards of one organization: their setup, the drafts of each person, and saving with them. */
export class WizardService {
  constructor(private readonly options: WizardServiceOptions) {}

  private now = () => this.options.now?.() ?? new Date();

  private async managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
    await this.options.assertManager(ctx);
    return withOrg(ctx, work);
  }

  private async row(tx: Transaction, ctx: OrgContext, id: string): Promise<Wizard> {
    const { rows } = uuid.safeParse(id).success
      ? await tx.execute(sql`SELECT * FROM wizards
          WHERE organization_id = ${ctx.orgId} AND id = ${id}`)
      : { rows: [] };
    if (!rows[0]) throw missing();
    return wizardOf(rows[0]);
  }

  // Setup

  async list(ctx: OrgContext): Promise<WizardRow[]> {
    const all = await this.managed(ctx, async (tx) =>
      (
        await tx.execute(sql`SELECT w.*, (SELECT count(*) FROM wizard_drafts d
            WHERE d.organization_id = w.organization_id AND d.wizard_id = w.id) AS drafts
          FROM wizards w WHERE w.organization_id = ${ctx.orgId}
          ORDER BY w.updated_at DESC, w.id`)
      ).rows.map((row) => ({ ...wizardOf(row), drafts: Number(row.drafts) })),
    );
    const rows = await openSetups(ctx, all);
    const forms = new Map<string, WizardForm>();
    for (const module of new Set(rows.map((row) => row.module)))
      forms.set(module, await this.options.form(ctx, module));
    return rows.map((row) => {
      const form = forms.get(row.module) as WizardForm;
      return {
        ...row,
        gone: goneFields(row.definition, form),
        layoutGone: row.layoutId !== form.layoutId,
      };
    });
  }

  get(ctx: OrgContext, id: string): Promise<Wizard> {
    return this.managed(ctx, (tx) => this.setupRow(tx, ctx, id));
  }

  /** The wizard for somebody who may change it. */
  private async setupRow(tx: Transaction, ctx: OrgContext, id: string): Promise<Wizard> {
    const wizard = await this.row(tx, ctx, id);
    await assertSetupOpen(ctx, [wizard.module], missing);
    return wizard;
  }

  profiles(ctx: OrgContext): Promise<WizardProfile[]> {
    return this.managed(ctx, (tx) => this.profileRows(tx, ctx));
  }
  private async profileRows(tx: Transaction, ctx: OrgContext): Promise<WizardProfile[]> {
    const { rows } = await tx.execute(sql`SELECT id, name FROM access_profiles
      WHERE organization_id = ${ctx.orgId} ORDER BY created_at, id`);
    return rows.map((row) => ({ id: String(row.id), name: String(row.name) }));
  }

  /** Stores a wizard that can be finished; `existing` replaces that one at that revision. */
  async save(
    ctx: OrgContext,
    raw: unknown,
    existing?: { id: string; revision: number },
  ): Promise<Wizard> {
    await this.options.assertManager(ctx);
    const input = parseWizard(raw);
    await assertSetupOpen(ctx, [input.module], () => new ValidationError({ module: ["invalid"] }));
    const form = await this.options.form(ctx, input.module);
    assertUsable(input, form);
    try {
      return await withOrg(ctx, async (tx) => {
        await this.checkProfiles(tx, ctx, input);
        const current = existing ? await this.setupRow(tx, ctx, existing.id) : null;
        await this.checkTools(tx, ctx, input, current, form);
        const values = sql`${input.name}, ${input.layoutId}, ${JSON.stringify(input.profiles)}::jsonb,
          ${JSON.stringify(input.definition)}::jsonb`;
        if (existing) {
          if (current?.module !== input.module) throw new ValidationError({ module: ["invalid"] });
          const { rows } = await tx.execute(sql`UPDATE wizards
            SET (name, layout_id, profiles, definition) = (${values}),
              revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
            WHERE organization_id = ${ctx.orgId} AND id = ${existing.id}
              AND revision = ${existing.revision} RETURNING *`);
          if (!rows[0]) throw stale();
          await this.dropDefaults(tx, ctx, existing.id, input.profiles);
          return wizardOf(rows[0]);
        }
        await this.assertRoom(tx, ctx, input.module);
        const { rows } = await tx.execute(sql`INSERT INTO wizards
            (organization_id, module, created_by, updated_by, name, layout_id, profiles, definition)
          VALUES (${ctx.orgId}, ${input.module}, ${ctx.userId}, ${ctx.userId}, ${values})
          RETURNING *`);
        return wizardOf(rows[0] as Row);
      });
    } catch (error) {
      if (isTaken(error)) throw new ValidationError({ name: ["name_taken"] });
      throw error;
    }
  }

  private async checkTools(
    tx: Transaction,
    ctx: OrgContext,
    input: WizardInput,
    current: Wizard | null,
    form: WizardForm,
  ) {
    const items = input.definition.screens.flatMap(screenItems);
    const widgets = items.filter((item) => item.kind === "widget");
    if (widgets.length) {
      await lockWidgetPlaces(tx, ctx);
      const active = new Set((await widgetChoices(ctx, "wizard", tx)).map(({ id }) => id));
      if (widgets.some(({ widgetId }) => !active.has(widgetId)))
        throw new ValidationError({ screens: ["widget_missing"] });
    }

    const queries = items.filter((item) => item.kind === "query");
    const previousItems = new Map(
      (current?.definition.screens ?? []).flatMap(screenItems).map((item) => [item.id, item]),
    );
    for (const item of queries) {
      const before = previousItems.get(item.id);
      if (!isDeepStrictEqual(before, item) && !(await isFunctionAdmin(ctx)))
        throw new ValidationError({ screens: ["query_admin"] });
      const { rows } = await tx.execute(sql`SELECT body FROM queries
        WHERE organization_id = ${ctx.orgId} AND id = ${item.queryId}`);
      if (!rows[0]) throw new ValidationError({ screens: ["query_missing"] });
      const { params } = parseQuery(String(rows[0].body));
      if (
        params.length !== Object.keys(item.parameters).length ||
        params.some((name) => !Object.hasOwn(item.parameters, name))
      )
        throw new ValidationError({ screens: ["query_parameters"] });
    }

    const previousButtons = new Map(
      (current?.definition.screens ?? [])
        .flatMap(({ buttons }) => buttons)
        .map((button) => [button.id, button]),
    );
    const fields = new Set(["id", ...form.placeable, ...Object.values(form.companions).flat()]);
    const source = { fields: async () => fields };
    for (const button of input.definition.screens.flatMap(({ buttons }) => buttons)) {
      const previous = previousButtons.get(button.id);
      const check = (call: WizardFunction, before?: WizardFunction) =>
        checkFunction(
          tx,
          ctx,
          source,
          input.module,
          { place: "edit", ...call },
          before ? { place: "edit", ...before } : null,
        );
      if (button.functionCall) await check(button.functionCall, previous?.functionCall);
      for (const call of button.customActions ?? [])
        await check(
          call,
          previous?.customActions?.find((one) => isDeepStrictEqual(one, call)),
        );
    }
  }

  private async checkProfiles(tx: Transaction, ctx: OrgContext, input: WizardInput) {
    const named = new Set([
      ...input.profiles,
      ...input.definition.screens.flatMap(({ buttons, rules }) => [
        ...buttons.flatMap(({ visibility }) => visibility.profiles),
        ...rules.flatMap(({ lockExcept }) => lockExcept),
      ]),
    ]);
    if (!named.size) return;
    const known = new Set((await this.profileRows(tx, ctx)).map(({ id }) => id));
    if ([...named].some((id) => !known.has(id)))
      throw new ValidationError({ profiles: ["profile_gone"] });
  }

  private async assertRoom(tx: Transaction, ctx: OrgContext, module: string) {
    const { rows } = await tx.execute(sql`SELECT count(*) AS count FROM wizards
      WHERE organization_id = ${ctx.orgId} AND module = ${module}`);
    if (Number(rows[0]?.count) >= WIZARD_LIMITS.perModule)
      throw new ValidationError({ module: ["limit"] });
  }

  /** A profile cannot start with a wizard that it may not use. */
  private async dropDefaults(
    tx: Transaction,
    ctx: OrgContext,
    id: string,
    profiles: readonly string[],
  ) {
    if (profiles.length)
      await tx.execute(sql`DELETE FROM wizard_defaults
        WHERE organization_id = ${ctx.orgId} AND wizard_id = ${id}
          AND NOT (${JSON.stringify(profiles)}::jsonb ? profile_id::text)`);
  }

  /** Switching off deletes the drafts, since nobody could go on with them. */
  setEnabled(ctx: OrgContext, id: string, enabled: boolean): Promise<Wizard> {
    return this.managed(ctx, async (tx) => {
      const current = await this.setupRow(tx, ctx, id);
      if (current.enabled === enabled) return current;
      if (!enabled)
        await tx.execute(sql`DELETE FROM wizard_drafts
          WHERE organization_id = ${ctx.orgId} AND wizard_id = ${id}`);
      const { rows } = await tx.execute(sql`UPDATE wizards SET enabled = ${enabled},
          revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`);
      return wizardOf(rows[0] as Row);
    });
  }

  /** Its drafts and its place as a default go with it; the records stay. */
  remove(ctx: OrgContext, id: string): Promise<Wizard> {
    return this.managed(ctx, async (tx) => {
      const wizard = await this.setupRow(tx, ctx, id);
      await tx.execute(sql`DELETE FROM wizards
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
      return wizard;
    });
  }

  /** A switched-off copy under a free name, so that it can be changed before anybody uses it. */
  copy(ctx: OrgContext, id: string, wanted: string): Promise<Wizard> {
    return this.managed(ctx, async (tx) => {
      await lockWidgetPlaces(tx, ctx);
      const wizard = await this.setupRow(tx, ctx, id);
      await this.assertRoom(tx, ctx, wizard.module);
      const { rows: names } = await tx.execute(sql`SELECT lower(name) AS name FROM wizards
        WHERE organization_id = ${ctx.orgId} AND module = ${wizard.module}`);
      const taken = new Set(names.map(({ name }) => String(name)));
      let name = "";
      for (let count = 1; !name || taken.has(name.toLowerCase()); count++) {
        const suffix = count === 1 ? "" : ` ${count}`;
        name =
          (wanted.trim() || wizard.name).slice(0, WIZARD_LIMITS.name - suffix.length).trimEnd() +
          suffix;
      }
      const { rows } = await tx.execute(sql`INSERT INTO wizards (organization_id, module, name,
          layout_id, enabled, profiles, definition, created_by, updated_by)
        SELECT organization_id, module, ${name}, layout_id, false, profiles, definition,
          ${ctx.userId}, ${ctx.userId}
        FROM wizards WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING *`);
      return wizardOf(rows[0] as Row);
    });
  }

  /** The wizard each profile starts with, by module and profile. */
  defaults(ctx: OrgContext): Promise<Record<string, Record<string, string>>> {
    return this.managed(ctx, async (tx) => {
      const { rows } = await tx.execute(sql`SELECT module, profile_id, wizard_id
        FROM wizard_defaults WHERE organization_id = ${ctx.orgId}`);
      const defaults: Record<string, Record<string, string>> = {};
      for (const row of rows) {
        const module = String(row.module);
        defaults[module] = { ...defaults[module], [String(row.profile_id)]: String(row.wizard_id) };
      }
      return defaults;
    });
  }

  /** Null gives a profile the standard form again. */
  setDefault(
    ctx: OrgContext,
    module: string,
    profileId: string,
    wizardId: string | null,
  ): Promise<Wizard | null> {
    return this.managed(ctx, async (tx) => {
      await assertSetupOpen(ctx, [module], missing);
      if (!(await this.profileRows(tx, ctx)).some(({ id }) => id === profileId))
        throw new ValidationError({ profiles: ["profile_gone"] });
      if (!wizardId) {
        await tx.execute(sql`DELETE FROM wizard_defaults WHERE organization_id = ${ctx.orgId}
          AND module = ${module} AND profile_id = ${profileId}`);
        return null;
      }
      const wizard = await this.row(tx, ctx, wizardId);
      if (wizard.module !== module) throw missing();
      if (!allows(wizard, profileId)) throw new ValidationError({ profiles: ["no_access"] });
      await tx.execute(sql`INSERT INTO wizard_defaults
          (organization_id, module, profile_id, wizard_id)
        VALUES (${ctx.orgId}, ${module}, ${profileId}, ${wizardId})
        ON CONFLICT (organization_id, module, profile_id)
        DO UPDATE SET wizard_id = excluded.wizard_id`);
      return wizard;
    });
  }

  // Use

  /** The switched-on wizards of a module that this person's profile may use. */
  async offered(ctx: OrgContext, module: string): Promise<Wizard[]> {
    const profileId = await this.options.profileId(ctx);
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT * FROM wizards
        WHERE organization_id = ${ctx.orgId} AND module = ${module} AND enabled
        ORDER BY lower(name), id`),
    );
    return rows.map(wizardOf).filter((wizard) => allows(wizard, profileId));
  }

  /** The id of the wizard this person's new records start with, whether it is offered or not. */
  async startsWith(ctx: OrgContext, module: string): Promise<string | null> {
    const profileId = await this.options.profileId(ctx);
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT wizard_id FROM wizard_defaults WHERE organization_id = ${ctx.orgId}
        AND module = ${module} AND profile_id = ${profileId}`),
    );
    return rows[0] ? String(rows[0].wizard_id) : null;
  }

  /** The wizard a record was last written with; null for the normal form. */
  async writtenWith(ctx: OrgContext, module: string, recordId: string): Promise<string | null> {
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT wizard_id FROM wizard_submissions WHERE organization_id = ${ctx.orgId}
        AND module = ${module} AND record_id = ${recordId} ORDER BY created_at DESC LIMIT 1`),
    );
    return rows[0] ? String(rows[0].wizard_id) : null;
  }

  /** One wizard as its user gets it, or the reason why it cannot be used. */
  private async usable(ctx: OrgContext, id: string): Promise<Wizard> {
    const wizard = await withOrg(ctx, (tx) => this.row(tx, ctx, id));
    if (!allows(wizard, await this.options.profileId(ctx))) throw missing();
    if (!wizard.enabled)
      throw new ConflictError(
        errorText("wizardOff", "This wizard has been switched off. Use the standard form."),
      );
    return wizard;
  }

  /** The module of a wizard that this person can use now. */
  moduleOf = async (ctx: OrgContext, id: string): Promise<string> =>
    (await this.usable(ctx, id)).module;

  /** A place on the reachable path, as seen by the person filling it in. */
  async readScreen(
    ctx: OrgContext,
    wizardId: string,
    screenId: string,
    recordId: string | null,
    values: RecordInput,
  ) {
    const wizard = await this.usable(ctx, wizardId);
    const path = wizardPath(wizard.definition);
    const index = path.findIndex(({ id }) => id === screenId);
    const screen = path[index];
    const mode = recordId ? "edit" : "create";
    const access = await getAccessSnapshot(ctx);
    if (!screen || !can(access, catalogueNameOf(wizard.module), mode)) throw missing();
    const records = this.options.records(ctx);
    const [form, metadata, stored] = await Promise.all([
      this.options.form(ctx, wizard.module),
      records.getModule(wizard.module),
      recordId ? records.get(wizard.module, recordId) : null,
    ]);
    if (form.layoutId !== wizard.layoutId || stored?.$access === "read") throw missing();
    const walked = path.slice(0, index + 1);
    const allowed = wayFields(walked, form.companions);
    const reader: WizardReader = {
      mode,
      profileId: access.profileId,
      runtime: {
        userId: ctx.userId,
        timeZone: ctx.timeZone,
        fiscalYear: ctx.fiscalYear,
        now: this.now(),
        stored: true,
      },
      fields: new Map(metadata.fields.map((field) => [field.apiName, field])),
      companions: form.companions,
      base: stored?.fields ?? {},
    };
    const typed = wizardReadableValues(
      allowed,
      metadata.fields.filter(({ readOnly }) => !readOnly),
      values,
      new Set(),
    );
    const state = wizardState(walked, typed, reader);
    if (
      walked.slice(0, -1).some((step) => {
        const link = step.buttons.find((button) => button.link);
        return !link || buttonState(link, state.values, reader) !== "shown";
      })
    )
      throw missing();
    const layout = layoutState(
      metadata.layoutRules ?? [],
      { id: recordId ?? "", fields: state.values },
      reader.runtime,
      reader.fields,
    );
    const hidden = new Set([...state.hidden, ...layout.hidden]);
    return { wizard, screen, allowed, reader, state, hidden, companions: form.companions };
  }

  async runCustomButton(
    ctx: OrgContext,
    wizardId: string,
    screenId: string,
    buttonId: string,
    recordId: string | null,
    values: RecordInput,
  ): Promise<ButtonResult> {
    const { wizard, screen, allowed, reader, state, hidden } = await this.readScreen(
      ctx,
      wizardId,
      screenId,
      recordId,
      values,
    );
    const button = screen.buttons.find(({ id }) => id === buttonId);
    if (
      !button?.functionCall ||
      !this.options.runFunction ||
      buttonState(button, state.values, reader) !== "shown"
    )
      throw missing();
    return this.options.runFunction(ctx, wizard.module, button.functionCall, {
      id: recordId,
      fields: wizardReadableValues(allowed, [...reader.fields.values()], state.values, hidden),
    });
  }

  // Drafts: every statement names the person, so nobody else's draft is ever read or changed.

  async saveDraft(
    ctx: OrgContext,
    raw: { id: string; wizardId: string; recordId: string | null; screenId: string },
    values: RecordInput,
  ): Promise<{ id: string; updatedAt: string }> {
    const id = parseInput(uuid, raw.id);
    const wizard = await this.usable(ctx, raw.wizardId);
    if (raw.recordId) await this.options.records(ctx).get(wizard.module, raw.recordId);
    const text = JSON.stringify(values);
    if (text.length > MAX_DRAFT_LENGTH)
      throw new ValidationError({
        wizard: [errorText("wizardDraftSize", "This form is too long to be kept as a draft.")],
      });
    return withOrg(ctx, async (tx) => {
      const { rows: count } = await tx.execute(sql`SELECT count(*) AS count FROM wizard_drafts
        WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId} AND id <> ${id}`);
      if (Number(count[0]?.count) >= MAX_DRAFTS)
        throw new ValidationError({
          wizard: [
            errorText(
              "wizardDraftLimit",
              `You can keep at most ${MAX_DRAFTS} drafts. Delete one first.`,
              { max: MAX_DRAFTS },
            ),
          ],
        });
      const { rows } = await tx.execute(sql`INSERT INTO wizard_drafts AS d
          (organization_id, id, wizard_id, user_id, record_id, screen_id, form_values)
        VALUES (${ctx.orgId}, ${id}, ${wizard.id}, ${ctx.userId}, ${raw.recordId},
          ${raw.screenId}, ${text}::jsonb)
        ON CONFLICT (organization_id, id) DO UPDATE
          SET screen_id = excluded.screen_id, form_values = excluded.form_values, updated_at = now()
          WHERE d.user_id = ${ctx.userId} AND d.wizard_id = excluded.wizard_id
        RETURNING updated_at`);
      if (!rows[0]) throw draftMissing();
      return { id, updatedAt: iso(rows[0].updated_at) };
    });
  }

  async drafts(ctx: OrgContext, module: string): Promise<WizardDraftRow[]> {
    return wizardDrafts(ctx, module, await this.options.profileId(ctx));
  }

  async draft(ctx: OrgContext, id: string): Promise<WizardDraft> {
    if (!uuid.safeParse(id).success) throw draftMissing();
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`SELECT * FROM wizard_drafts WHERE organization_id = ${ctx.orgId}
        AND user_id = ${ctx.userId} AND id = ${id}`),
    );
    if (!rows[0]) throw draftMissing();
    return draftOf(rows[0]);
  }

  async removeDraft(ctx: OrgContext, id: string): Promise<void> {
    if (!uuid.safeParse(id).success) throw draftMissing();
    const { rows } = await withOrg(ctx, (tx) =>
      tx.execute(sql`DELETE FROM wizard_drafts WHERE organization_id = ${ctx.orgId}
        AND user_id = ${ctx.userId} AND id = ${id} RETURNING id`),
    );
    if (!rows[0]) throw draftMissing();
  }

  // Saving

  /**
   * Writes the record of a finished wizard. Nothing the browser says about the way there is
   * believed: the way, the rules and the buttons are worked out again, and the record service
   * checks the record like one of the normal form.
   */
  async submit(
    ctx: OrgContext,
    wizardId: string,
    { token: rawToken, buttonId, recordId, values }: WizardSubmission,
  ): Promise<{ id: string; functionResults?: ButtonResult[] }> {
    const token = parseInput(uuid, rawToken);
    const wizard = await this.usable(ctx, wizardId);
    const first = await this.claim(ctx, wizard, token);
    if (first) return first;
    let record: RecordData;
    let button: WizardButton;
    try {
      const checked = await this.checked(ctx, wizard, buttonId, recordId, values);
      button = checked.button;
      const records = this.options.records(ctx);
      record = recordId
        ? await records.update(wizard.module, recordId, checked.input)
        : await records.create(wizard.module, checked.input);
    } catch (error) {
      // Nothing was stored, so the same form may try again.
      await withOrg(ctx, (tx) =>
        tx.execute(sql`DELETE FROM wizard_submissions WHERE organization_id = ${ctx.orgId}
          AND user_id = ${ctx.userId} AND token = ${token}`),
      );
      throw error;
    }
    await withOrg(ctx, async (tx) => {
      await tx.execute(sql`UPDATE wizard_submissions SET record_id = ${record.id}
        WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId} AND token = ${token}`);
      // A form keeps its draft under the token of its save.
      await tx.execute(sql`DELETE FROM wizard_drafts WHERE organization_id = ${ctx.orgId}
        AND user_id = ${ctx.userId} AND id = ${token}`);
    });
    if (button.actions.length)
      // The record is stored; a failure here must not look like a failed save.
      await this.options
        .follow(ctx, {
          key: `wizard:${ctx.userId}:${token}`,
          wizard,
          record,
          actions: button.actions,
        })
        .catch((error) => console.error("Wizard actions failed to start", error));
    const functionResults: ButtonResult[] = [];
    for (const call of button.customActions ?? []) {
      if (!this.options.runFunction) break;
      try {
        functionResults.push(
          await this.options.runFunction(ctx, wizard.module, call, {
            id: record.id,
            fields: record.fields,
          }),
        );
      } catch {
        functionResults.push({ runId: "", ok: false, reason: null, refusal: null, result: null });
      }
    }
    return { id: record.id, ...(functionResults.length ? { functionResults } : {}) };
  }

  /** Null for the first press; a later one gets the record of the first. */
  private async claim(
    ctx: OrgContext,
    wizard: Wizard,
    token: string,
  ): Promise<{ id: string } | null> {
    const until = Date.now() + (this.options.patience ?? 15_000);
    for (;;) {
      const state = await withOrg(ctx, async (tx) => {
        const { rows } = await tx.execute(sql`INSERT INTO wizard_submissions
            (organization_id, user_id, token, wizard_id, module)
          VALUES (${ctx.orgId}, ${ctx.userId}, ${token}, ${wizard.id}, ${wizard.module})
          ON CONFLICT DO NOTHING RETURNING token`);
        if (rows[0]) return "mine" as const;
        const { rows: other } = await tx.execute(sql`SELECT record_id,
            created_at < now() - interval '2 minutes' AS old
          FROM wizard_submissions WHERE organization_id = ${ctx.orgId}
            AND user_id = ${ctx.userId} AND token = ${token}`);
        if (!other[0]) return "gone" as const;
        if (other[0].record_id) return { id: String(other[0].record_id) };
        if (other[0].old !== true) return "busy" as const;
        // The server stopped in the middle; the person has to look before trying again.
        await tx.execute(sql`DELETE FROM wizard_submissions WHERE organization_id = ${ctx.orgId}
          AND user_id = ${ctx.userId} AND token = ${token}`);
        return "lost" as const;
      });
      if (state === "mine") return null;
      if (typeof state === "object") return state;
      if (state === "lost")
        throw new ConflictError(
          errorText(
            "wizardSaveLost",
            "An earlier save was interrupted. Check whether the record is in the list before you save again.",
          ),
        );
      if (Date.now() > until)
        throw new ConflictError(
          errorText("wizardSaveBusy", "This form is already being saved. Wait a moment."),
        );
      if (state === "busy") await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  private async checked(
    ctx: OrgContext,
    wizard: Wizard,
    buttonId: string,
    recordId: string | null,
    values: RecordInput,
  ): Promise<{ input: RecordInput; button: WizardButton }> {
    const refuse = (key: string, text: string) =>
      new ValidationError({ wizard: [errorText(key, text)] });
    const records = this.options.records(ctx);
    const [metadata, form, profileId, stored] = await Promise.all([
      records.getModule(wizard.module),
      this.options.form(ctx, wizard.module),
      this.options.profileId(ctx),
      recordId ? records.get(wizard.module, recordId) : null,
    ]);
    if (form.layoutId !== wizard.layoutId)
      throw refuse(
        "wizardLayoutGone",
        "The layout of this wizard no longer exists. Use the standard form.",
      );
    const way = wayTo(wizard.definition, buttonId);
    const button = way?.buttons.at(-1);
    if (!way || !button)
      throw refuse("wizardChanged", "This wizard was changed meanwhile. Reload the page.");
    const onWay = wayFields(way.screens, form.companions);
    // A value the form was opened with may belong to a field that no screen asks; one that a
    // screen off this way asks was never confirmed.
    const known = new Set([...form.placeable, ...Object.values(form.companions).flat()]);
    const elsewhere = wayFields(wizard.definition.screens, form.companions);
    const strange = Object.keys(values).filter(
      (name) => !onWay.has(name) && (elsewhere.has(name) || !known.has(name)),
    );
    if (strange.length)
      throw new ValidationError(
        Object.fromEntries(
          strange.map((name) => [
            name,
            [errorText("wizardFieldOff", "This field is not on the screens of the wizard.")],
          ]),
        ),
      );
    const fields = new Map(metadata.fields.map((field) => [field.apiName, field]));
    const reader: WizardReader = {
      mode: recordId ? "edit" : "create",
      profileId,
      runtime: {
        userId: ctx.userId,
        timeZone: ctx.timeZone,
        ...(ctx.fiscalYear ? { fiscalYear: ctx.fiscalYear } : {}),
        now: this.now(),
        stored: true,
      },
      fields,
      companions: form.companions,
      base: stored?.fields ?? {},
    };
    const state = wizardState(way.screens, values, reader);
    if (way.buttons.some((step) => buttonState(step, state.values, reader) !== "shown"))
      throw refuse(
        "wizardButtonOff",
        "With these values the wizard cannot be finished this way. Check the screens again.",
      );
    const input: Record<string, RecordInput[string]> = {};
    for (const [name, value] of Object.entries(values))
      if (!state.hidden.has(name)) input[name] = value;
    for (const [name, value] of state.set) {
      const field = fields.get(name);
      if (field && !field.readOnly && !(stored && same(stored.fields[name], value)))
        input[name] = value;
      else if (stored) delete input[name];
    }

    const problems: FieldErrorInput = {};
    // A field may have been filled before another answer locked it; one that was locked from the
    // start may not change.
    const before = wizardState(way.screens, {}, reader);
    for (const name of state.locked) {
      if (!before.locked.has(name) || state.set.has(name) || !Object.hasOwn(input, name)) continue;
      // A new record gets the default of the field from the record service.
      if (!stored) delete input[name];
      else if (!same(input[name], stored.fields[name]))
        problems[name] = [errorText("wizardLocked", "This field is locked and cannot be changed.")];
    }
    const layout = layoutState(
      metadata.layoutRules ?? [],
      { id: "", fields: state.values },
      reader.runtime,
      fields,
    );
    for (const name of state.required) {
      const field = fields.get(name);
      if (!field || field.readOnly || layout.hidden.has(name)) continue;
      const value = state.values[name];
      if (isEmptyValue(value) || (field.subform && subformRows(value).every(isBlankRow)))
        problems[name] = [errorText("requiredField", "This field is required.")];
    }
    if (Object.keys(problems).length) throw new ValidationError(problems);
    return { input, button };
  }
}

const draftOf = (row: Row): WizardDraft => ({
  id: String(row.id),
  wizardId: String(row.wizard_id),
  recordId: row.record_id === null ? null : String(row.record_id),
  screenId: String(row.screen_id),
  values: row.form_values as RecordInput,
  updatedAt: iso(row.updated_at),
});
