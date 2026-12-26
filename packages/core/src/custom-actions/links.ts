import { sql } from "drizzle-orm";
import { z } from "zod";
import { ConflictError, errorText, parseInput, ValidationError } from "../errors";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { type AddressEncoding, opensTab } from "./address";
import { MAX_LINKS } from "./limits";
import {
  type ActionSource,
  type ActionStamp,
  addressInput,
  assertCustomizer,
  checkAddress,
  checkProfiles,
  encodingInput,
  isUnique,
  listOf,
  lockModule,
  missing,
  moduleReader,
  nameTaken,
  profilesInput,
  resolveAddress,
  stale,
  stampOf,
  uuidArray,
} from "./store";

export interface CustomLinkInput {
  name: string;
  description: string;
  url: string;
  encoding: AddressEncoding;
  profileIds: readonly string[];
}
/** A link as the settings show it. */
export interface CustomLink extends CustomLinkInput, ActionStamp {
  id: string;
  module: string;
  revision: number;
}
/** A link as the people who may use it receive it: without its address. */
export interface OfferedLink {
  id: string;
  name: string;
  description: string;
  /** False when a mail or phone program takes over instead of a new tab. */
  opensTab: boolean;
}

export const customLinkInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(50),
  description: z.string().trim().max(250),
  url: addressInput,
  encoding: encodingInput,
  profileIds: profilesInput,
});
const uuid = z.uuid();

async function read(tx: Transaction, orgId: string, module: string): Promise<CustomLink[]> {
  const { rows } = await tx.execute(sql`
    SELECT * FROM custom_links WHERE organization_id = ${orgId} AND module = ${module}
    ORDER BY created_at, id`);
  return rows.map((row) => ({
    id: String(row.id),
    module: String(row.module),
    name: String(row.name),
    description: String(row.description),
    url: String(row.url),
    encoding: row.encoding as AddressEncoding,
    profileIds: listOf(row.profile_ids),
    revision: Number(row.revision),
    ...stampOf(row),
  }));
}

export function createCustomLinkService(source: ActionSource) {
  const usable = async (ctx: OrgContext, module: string) => {
    const { profileId } = await moduleReader(ctx, module);
    const links = await withOrg(ctx, (tx) => read(tx, ctx.orgId, module));
    return links.filter((link) => link.profileIds.includes(profileId));
  };
  return {
    /** Every link of the module, for the settings. */
    async list(ctx: OrgContext, module: string): Promise<CustomLink[]> {
      await assertCustomizer(ctx, module);
      return withOrg(ctx, (tx) => read(tx, ctx.orgId, module));
    },

    async create(ctx: OrgContext, module: string, input: CustomLinkInput): Promise<string> {
      await assertCustomizer(ctx, module);
      const link = parseInput(customLinkInputSchema, input);
      await checkAddress(source, ctx, module, link.url);
      return withOrg(ctx, async (tx) => {
        await lockModule(tx, "custom_links", ctx.orgId, module);
        await checkProfiles(tx, ctx.orgId, link.profileIds);
        if ((await read(tx, ctx.orgId, module)).length >= MAX_LINKS) {
          const text = errorText(
            "customLinkLimit",
            `A module can have at most ${MAX_LINKS} links.`,
            {
              max: MAX_LINKS,
            },
          );
          throw new ValidationError({}, text, "limit");
        }
        const { rows } = await tx.execute(sql`
          INSERT INTO custom_links (organization_id, module, name, description, url, encoding,
            profile_ids, created_by, updated_by)
          VALUES (${ctx.orgId}, ${module}, ${link.name}, ${link.description}, ${link.url},
            ${link.encoding}, ${uuidArray(link.profileIds)}, ${ctx.userId}, ${ctx.userId})
          RETURNING id`);
        return String(rows[0]?.id);
      }).catch((error) => {
        throw isUnique(error) ? nameTaken() : error;
      });
    },

    /** `revision` is the one the form was opened with. */
    async update(
      ctx: OrgContext,
      module: string,
      id: string,
      revision: number,
      input: CustomLinkInput,
    ): Promise<void> {
      await assertCustomizer(ctx, module);
      const linkId = parseInput(uuid, id);
      const link = parseInput(customLinkInputSchema, input);
      await checkAddress(source, ctx, module, link.url);
      await withOrg(ctx, async (tx) => {
        await checkProfiles(tx, ctx.orgId, link.profileIds);
        const { rowCount } = await tx.execute(sql`
          UPDATE custom_links SET name = ${link.name}, description = ${link.description},
            url = ${link.url}, encoding = ${link.encoding},
            profile_ids = ${uuidArray(link.profileIds)}, updated_by = ${ctx.userId},
            updated_at = now(), revision = revision + 1
          WHERE organization_id = ${ctx.orgId} AND module = ${module} AND id = ${linkId}
            AND revision = ${revision}`);
        if (rowCount) return;
        const exists = (await read(tx, ctx.orgId, module)).some((row) => row.id === linkId);
        throw exists ? new ConflictError(stale()) : missing();
      }).catch((error) => {
        throw isUnique(error) ? nameTaken() : error;
      });
    },

    /** Answers the name of the deleted link. */
    async remove(ctx: OrgContext, module: string, id: string): Promise<string> {
      await assertCustomizer(ctx, module);
      const linkId = parseInput(uuid, id);
      return withOrg(ctx, async (tx) => {
        const { rows } = await tx.execute(sql`
          DELETE FROM custom_links
          WHERE organization_id = ${ctx.orgId} AND module = ${module} AND id = ${linkId}
          RETURNING name`);
        if (!rows[0]) throw missing();
        return String(rows[0].name);
      });
    },

    /** The links the reader's profile may use. */
    async offered(ctx: OrgContext, module: string): Promise<OfferedLink[]> {
      return (await usable(ctx, module)).map(({ id, name, description, url }) => ({
        id,
        name,
        description,
        opensTab: opensTab(url),
      }));
    },

    /** The address of a link for one record the reader may open. */
    async open(ctx: OrgContext, module: string, id: string, recordId: string): Promise<string> {
      const link = (await usable(ctx, module)).find((row) => row.id === id);
      if (!link) throw missing();
      return resolveAddress(source, ctx, module, link, { recordIds: [recordId] });
    },
  };
}
export type CustomLinkService = ReturnType<typeof createCustomLinkService>;
