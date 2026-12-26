import { type SQL, sql } from "drizzle-orm";
import { profileChoices } from "../access/made-modules";
import { assertSetupOpen, closedSetups } from "../access/team-setup";
import { isUuid, pgCode, rowsOf } from "../approvals/shared";
import { parse } from "../automation/validate";
import { refusalText } from "../customization/refusals";
import { ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import { type FunctionArgument, isFunctionAdmin } from "../functions";
import type { RecordService } from "../records/contract";
import { type OrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import { foldCase } from "../text";
import {
  apiNameOf,
  createKioskSchema,
  emptyKiosk,
  type FieldsOf,
  KIOSK_LIMITS,
  type Kiosk,
  type KioskDefinition,
  type KioskFunctionInfo,
  type KioskPlace,
  type KioskUse,
  kioskHeadSchema,
  kioskModules,
  placeInputSchema,
} from "./model";
import { kioskOf, placeOf } from "./store";
import { assertKioskPublishable, parseKiosk } from "./validate";

export interface KioskSetupOptions {
  /** Throws unless the caller may customize modules. */
  assertManager(ctx: OrgContext): Promise<void>;
  records(ctx: OrgContext): Pick<RecordService, "getModule">;
  /** Blueprint transitions that ask for a kiosk, by kiosk id. */
  blueprintUses(
    ctx: OrgContext,
  ): Promise<ReadonlyMap<string, readonly (KioskUse & { module: string })[]>>;
  /** Allowed functions of the organization; defaults to standalone and button functions in DB. */
  functions?(ctx: OrgContext): Promise<ReadonlyMap<string, KioskFunctionInfo>>;
  /** Whether the caller may connect or change function actions; defaults to administrators. */
  isFunctionAdmin?(ctx: OrgContext): Promise<boolean>;
}

/** Allowed functions of the organization for kiosk validation. */
export async function loadKioskFunctions(
  ctx: OrgContext,
): Promise<ReadonlyMap<string, KioskFunctionInfo>> {
  return withOrg(ctx, async (tx) => {
    const rows = rowsOf(
      await tx.execute(sql`SELECT id, name, arguments FROM functions
        WHERE organization_id = ${ctx.orgId} AND category IN ('standalone', 'button')`),
    );
    return new Map(
      rows.map((row) => [
        String(row.id),
        {
          id: String(row.id),
          name: String(row.name),
          arguments: row.arguments as readonly FunctionArgument[],
          enabled: true,
        },
      ]),
    );
  });
}

/** Normalized signature of all function actions in a definition, to detect edits by non-admins. */
function functionCallsOf(definition: KioskDefinition | null): string {
  if (!definition) return "[]";
  return JSON.stringify(
    definition.elements
      .flatMap((element) =>
        element.kind === "action" && element.action.kind === "function"
          ? [
              [
                element.id,
                element.action.functionId,
                element.action.wait,
                [...element.action.arguments]
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map(({ name, from }) => [name, from]),
              ],
            ]
          : [],
      )
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
}

export interface KioskRow extends Kiosk {
  uses: readonly KioskUse[];
}

export const kioskMissing = () => new NotFoundError(errorText("kioskNotFound", "Kiosk not found."));
const stale = () =>
  new ConflictError(errorText("kioskChanged", "Somebody else changed this kiosk. Open it again."));

/** Its own module and those its draft or its published version works with. */
export const modulesOf = ({ module, draft, published }: Kiosk): string[] =>
  [draft, published].flatMap((version) => (version ? kioskModules(version, module) : []));

/** The modules a definition works with, each with the fields the caller sees. */
export async function moduleFields(
  records: Pick<RecordService, "getModule">,
  definition: KioskDefinition,
  module: string | null,
): Promise<FieldsOf> {
  const known = new Map(
    await Promise.all(
      kioskModules(definition, module).map(
        async (name) => [name, (await records.getModule(name)).fields] as const,
      ),
    ),
  );
  return (name) => known.get(name) ?? [];
}

/** Setup of kiosks. Every call checks the caller's profile. */
export class KioskSetup {
  constructor(private readonly options: KioskSetupOptions) {}

  private async rows(tx: Transaction, ctx: OrgContext, where: SQL = sql`true`): Promise<Kiosk[]> {
    return rowsOf(
      await tx.execute(
        sql`SELECT * FROM kiosks WHERE organization_id = ${ctx.orgId} AND ${where} ORDER BY name_key`,
      ),
    ).map(kioskOf);
  }

  private async find(ctx: OrgContext, id: string): Promise<Kiosk> {
    const [kiosk] = isUuid(id)
      ? await withOrg(ctx, (tx) => this.rows(tx, ctx, sql`id = ${id}`))
      : [];
    if (!kiosk) throw kioskMissing();
    await assertSetupOpen(ctx, modulesOf(kiosk), kioskMissing);
    return kiosk;
  }

  private readPlaces(ctx: OrgContext): Promise<KioskPlace[]> {
    return withOrg(ctx, async (tx) =>
      rowsOf(
        await tx.execute(
          sql`SELECT * FROM kiosk_places WHERE organization_id = ${ctx.orgId} ORDER BY id`,
        ),
      ).map(placeOf),
    );
  }

  /**
   * Where a kiosk opens from: its places, custom buttons and blueprints. `unnamed` tells of a
   * blueprint in a team module that the person does not set up.
   */
  private async uses(
    ctx: OrgContext,
  ): Promise<(id: string) => { uses: KioskUse[]; unnamed: boolean }> {
    const [places, blueprints, closed] = await Promise.all([
      this.readPlaces(ctx),
      this.options.blueprintUses(ctx),
      closedSetups(ctx),
    ]);
    return (id) => {
      const found = blueprints.get(id) ?? [];
      const open = found.filter(({ module }) => !closed.has(module));
      return {
        uses: [...places.filter(({ kioskId }) => kioskId === id), ...open].map(
          ({ kind, title }) => ({ kind, title }),
        ),
        unnamed: open.length < found.length,
      };
    };
  }

  private async assertUnused(ctx: OrgContext, id: string): Promise<void> {
    const { uses, unnamed } = (await this.uses(ctx))(id);
    if (!uses.length && unnamed) throw new ConflictError(refusalText("globalSetTeam"));
    if (!uses.length) return;
    const names = [...new Set(uses.map(({ title }) => title))].slice(0, 5).join(", ");
    throw new ConflictError(
      errorText("kioskUsed", `This kiosk is in use: ${names}. Take it out there first.`, { names }),
    );
  }

  async list(ctx: OrgContext): Promise<KioskRow[]> {
    await this.options.assertManager(ctx);
    const [kiosks, usesOf, closed] = await Promise.all([
      withOrg(ctx, (tx) => this.rows(tx, ctx)),
      this.uses(ctx),
      closedSetups(ctx),
    ]);
    return kiosks
      .filter((kiosk) => !modulesOf(kiosk).some((module) => closed.has(module)))
      .map((kiosk) => ({ ...kiosk, uses: usesOf(kiosk.id).uses }));
  }

  async get(ctx: OrgContext, id: string): Promise<Kiosk> {
    await this.options.assertManager(ctx);
    return this.find(ctx, id);
  }

  private async named<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (pgCode(error) !== "23505") throw error;
      let current: unknown = error;
      let api = false;
      for (let depth = 0; depth < 4 && current; depth++) {
        if ((current as { constraint?: unknown }).constraint === "kiosks_api_name") api = true;
        current = (current as { cause?: unknown }).cause;
      }
      throw new ValidationError(
        api
          ? { apiName: [errorText("kioskApiName", "Another kiosk already has this API name.")] }
          : { name: [errorText("kioskName", "Another kiosk already has this name.")] },
      );
    }
  }

  private insert(
    ctx: OrgContext,
    kiosk: Pick<Kiosk, "name" | "apiName" | "description" | "module"> & { draft: KioskDefinition },
  ): Promise<Kiosk> {
    return this.named(() =>
      withOrg(ctx, async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`kiosks:${ctx.orgId}`}, 0))`,
        );
        const [row] = rowsOf(
          await tx.execute(sql`INSERT INTO kiosks (organization_id, name, name_key, api_name,
              description, module, draft, created_by, updated_by)
            SELECT ${ctx.orgId}, ${kiosk.name}, ${foldCase(kiosk.name)}, ${kiosk.apiName},
              ${kiosk.description}, ${kiosk.module}, ${JSON.stringify(kiosk.draft)}::jsonb,
              ${ctx.userId}, ${ctx.userId}
            WHERE (SELECT count(*) FROM kiosks WHERE organization_id = ${ctx.orgId})
              < ${KIOSK_LIMITS.kiosks}
            RETURNING *`),
        );
        if (!row)
          throw new ConflictError(
            errorText("kioskLimit", `You can have at most ${KIOSK_LIMITS.kiosks} kiosks.`, {
              max: KIOSK_LIMITS.kiosks,
            }),
          );
        return kioskOf(row);
      }),
    );
  }

  async create(ctx: OrgContext, raw: unknown, initial?: unknown): Promise<Kiosk> {
    await this.options.assertManager(ctx);
    const input = parse(createKioskSchema, raw);
    await assertSetupOpen(ctx, [input.module]);
    if (input.module) await this.options.records(ctx).getModule(input.module);
    const draft = initial === undefined ? emptyKiosk() : parseKiosk(initial);
    await assertSetupOpen(ctx, kioskModules(draft, input.module));
    await this.assertFunctionRights(ctx, { draft: null, published: null }, draft);
    return this.insert(ctx, { ...input, draft });
  }

  /** A copy is a draft that opens from nowhere. `name` is what the screen calls it. */
  async copy(ctx: OrgContext, id: string, name: string): Promise<Kiosk> {
    await this.options.assertManager(ctx);
    const source = await this.find(ctx, id);
    const taken = await withOrg(ctx, (tx) => this.rows(tx, ctx));
    const free = (wanted: string, max: number, used: readonly string[], join: string) => {
      for (let count = 1; ; count++) {
        const tail = count === 1 ? "" : `${join}${count}`;
        const candidate = wanted.slice(0, max - tail.length) + tail;
        if (!used.includes(foldCase(candidate))) return candidate;
      }
    };
    const head = parse(kioskHeadSchema, {
      name: name.slice(0, KIOSK_LIMITS.name),
      description: source.description,
    });
    return this.insert(ctx, {
      description: head.description,
      module: source.module,
      name: free(
        head.name,
        KIOSK_LIMITS.name,
        taken.map((kiosk) => foldCase(kiosk.name)),
        " ",
      ),
      apiName: free(
        apiNameOf(head.name) || source.apiName,
        50,
        taken.map((kiosk) => foldCase(kiosk.apiName)),
        "_",
      ),
      draft: source.draft ?? source.published ?? emptyKiosk(),
    });
  }

  private async change(
    ctx: OrgContext,
    id: string,
    revision: number,
    set: SQL,
    where: SQL = sql`true`,
  ): Promise<Kiosk> {
    const [row] = await this.named(() =>
      withOrg(ctx, async (tx) =>
        rowsOf(
          await tx.execute(sql`UPDATE kiosks SET ${set}, revision = revision + 1,
              updated_by = ${ctx.userId}, updated_at = now()
            WHERE organization_id = ${ctx.orgId} AND id = ${id} AND revision = ${revision}
              AND ${where}
            RETURNING *`),
        ),
      ),
    );
    if (!row) throw stale();
    return kioskOf(row);
  }

  private head(input: { head: unknown }): SQL {
    const head = parse(kioskHeadSchema, input.head);
    return sql`name = ${head.name}, name_key = ${foldCase(head.name)},
      description = ${head.description}`;
  }

  private async assertFunctionRights(
    ctx: OrgContext,
    before: Pick<Kiosk, "draft" | "published">,
    next: KioskDefinition,
  ): Promise<void> {
    const kept = functionCallsOf(before.draft ?? before.published) === functionCallsOf(next);
    if (kept) return;
    const may = await (this.options.isFunctionAdmin ?? isFunctionAdmin)(ctx);
    if (!may)
      throw new ValidationError({
        elements: [
          errorText(
            "kioskFunctionAdmin",
            "Only administrators can choose what function a kiosk runs.",
          ),
        ],
      });
  }

  /** Keeps unfinished work; people go on with the published version. */
  async saveDraft(
    ctx: OrgContext,
    id: string,
    revision: number,
    input: { head: unknown; definition: unknown },
  ): Promise<Kiosk> {
    const kiosk = await this.get(ctx, id);
    const draft = parseKiosk(input.definition);
    await this.assertFunctionRights(ctx, kiosk, draft);
    return this.change(
      ctx,
      id,
      revision,
      sql`${this.head(input)}, draft = ${JSON.stringify(draft)}::jsonb`,
    );
  }

  /** Puts a version to work and switches the kiosk on. Runs under way keep their version. */
  async publish(
    ctx: OrgContext,
    id: string,
    revision: number,
    input: { head: unknown; definition: unknown },
  ): Promise<Kiosk> {
    const kiosk = await this.get(ctx, id);
    const definition = parseKiosk(input.definition);
    await this.assertFunctionRights(ctx, kiosk, definition);
    await this.assertPublishable(ctx, kiosk, definition);
    return this.change(
      ctx,
      id,
      revision,
      sql`${this.head(input)}, published = ${JSON.stringify(definition)}::jsonb, draft = NULL,
        enabled = true, version = version + 1`,
    );
  }

  private async assertPublishable(ctx: OrgContext, kiosk: Kiosk, definition: KioskDefinition) {
    const hasFunctions = definition.elements.some(
      (element) => element.kind === "action" && element.action.kind === "function",
    );
    const [fields, functions] = await Promise.all([
      moduleFields(this.options.records(ctx), definition, kiosk.module),
      hasFunctions
        ? (this.options.functions ?? loadKioskFunctions)(ctx)
        : Promise.resolve(undefined),
    ]);
    assertKioskPublishable(definition, kiosk.module, fields, functions ? { functions } : {});
  }

  /** Goes back to the published version; a kiosk that never had one cannot. */
  async discardDraft(ctx: OrgContext, id: string, revision: number): Promise<Kiosk> {
    const kiosk = await this.get(ctx, id);
    if (!kiosk.published) throw stale();
    return this.change(ctx, id, revision, sql`draft = NULL`);
  }

  /** On only with a version that still works; off only while nothing opens it. */
  async setEnabled(
    ctx: OrgContext,
    id: string,
    enabled: boolean,
    revision?: number,
  ): Promise<Kiosk> {
    const kiosk = await this.get(ctx, id);
    if (revision !== undefined && kiosk.revision !== revision) throw stale();
    if (enabled) {
      if (!kiosk.published)
        throw new ConflictError(
          errorText("kioskUnpublished", "Publish the kiosk before you switch it on."),
        );
      await this.assertPublishable(ctx, kiosk, kiosk.published);
      return this.change(ctx, id, kiosk.revision, sql`enabled = true`);
    }
    await this.assertUnused(ctx, id);
    return this.change(
      ctx,
      id,
      kiosk.revision,
      sql`enabled = false`,
      sql`NOT EXISTS (SELECT 1 FROM kiosk_places p
        WHERE p.organization_id = kiosks.organization_id AND p.kiosk_id = kiosks.id)`,
    );
  }

  async remove(ctx: OrgContext, id: string): Promise<Kiosk> {
    const kiosk = await this.get(ctx, id);
    await this.assertUnused(ctx, id);
    try {
      await withOrg(ctx, (tx) =>
        tx.execute(sql`DELETE FROM kiosks WHERE organization_id = ${ctx.orgId} AND id = ${id}`),
      );
    } catch (error) {
      // Somebody gave it a place at the same moment.
      if (pgCode(error) === "23503") await this.assertUnused(ctx, id);
      throw error;
    }
    return kiosk;
  }

  async places(ctx: OrgContext, id: string): Promise<KioskPlace[]> {
    await this.get(ctx, id);
    return (await this.readPlaces(ctx)).filter(({ kioskId }) => kioskId === id);
  }

  /** The kiosk opens from the home page, or from the records of its own module. */
  async place(ctx: OrgContext, id: string, raw: unknown): Promise<KioskPlace> {
    const kiosk = await this.get(ctx, id);
    const input = parse(placeInputSchema, raw);
    if ((input.kind === "record") !== Boolean(kiosk.module))
      throw new ValidationError({
        kind: [
          errorText(
            "kioskPlace",
            "A kiosk with a module opens from its records, one without from the home page.",
          ),
        ],
      });
    const known = new Set(
      (await profileChoices(ctx)).filter((p) => p.kind !== "administrator").map((p) => p.id),
    );
    return this.addPlace(ctx, kiosk, {
      kind: input.kind,
      target: input.kind === "record" ? (kiosk.module ?? "") : "",
      title: input.title,
      profileIds: [...new Set(input.profileIds)].filter((profile) => known.has(profile)),
    });
  }

  /**
   * For custom buttons: notes that the button `buttonId` opens the kiosk, so the kiosk cannot be
   * switched off or deleted under it. Who sees the button is the button's own business. One that
   * stands `onRecords` takes over from a place the kiosk itself had there.
   */
  async placeButton(
    ctx: OrgContext,
    id: string,
    button: { id: string; title: string; onRecords?: boolean },
  ): Promise<KioskPlace> {
    const kiosk = await this.get(ctx, id);
    return withOrg(ctx, async (tx) => {
      const place = await this.addPlace(ctx, kiosk, {
        kind: "button",
        target: button.id,
        title: button.title,
        profileIds: [],
      });
      if (button.onRecords)
        await tx.execute(sql`DELETE FROM kiosk_places WHERE organization_id = ${ctx.orgId}
          AND kiosk_id = ${id} AND kind = 'record'`);
      return place;
    });
  }

  private async addPlace(
    ctx: OrgContext,
    kiosk: Kiosk,
    place: Omit<KioskPlace, "id" | "kioskId">,
  ): Promise<KioskPlace> {
    const row = await withOrg(ctx, async (tx) => {
      // The lock keeps the kiosk on until its place is there.
      const [on] = rowsOf(
        await tx.execute(sql`SELECT enabled FROM kiosks WHERE organization_id = ${ctx.orgId}
          AND id = ${kiosk.id} AND enabled FOR UPDATE`),
      );
      if (!on)
        throw new ConflictError(
          errorText("kioskOff", `The kiosk "${kiosk.name}" is not switched on.`, {
            name: kiosk.name,
          }),
        );
      return rowsOf(
        await tx.execute(sql`INSERT INTO kiosk_places
            (organization_id, kiosk_id, kind, target, title, profile_ids, created_by)
          VALUES (${ctx.orgId}, ${kiosk.id}, ${place.kind}, ${place.target}, ${place.title},
            ${JSON.stringify(place.profileIds)}::jsonb, ${ctx.userId})
          ON CONFLICT (organization_id, kiosk_id, kind, target)
            DO UPDATE SET title = excluded.title, profile_ids = excluded.profile_ids
          RETURNING *`),
      )[0];
    });
    if (!row) throw kioskMissing();
    return placeOf(row);
  }

  async removePlace(ctx: OrgContext, id: string, placeId: string): Promise<void> {
    await this.get(ctx, id);
    if (!isUuid(placeId)) return;
    await withOrg(ctx, (tx) =>
      tx.execute(sql`DELETE FROM kiosk_places WHERE organization_id = ${ctx.orgId}
        AND kiosk_id = ${id} AND id = ${placeId}`),
    );
  }

  /** For custom buttons: the button was deleted or opens something else now. */
  async removeButton(ctx: OrgContext, buttonId: string): Promise<void> {
    await this.options.assertManager(ctx);
    await withOrg(ctx, (tx) =>
      tx.execute(sql`DELETE FROM kiosk_places WHERE organization_id = ${ctx.orgId}
        AND kind = 'button' AND target = ${buttonId}`),
    );
  }
}
