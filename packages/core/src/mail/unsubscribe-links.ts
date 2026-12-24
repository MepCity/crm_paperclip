import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { type Row, rowsOf } from "../approvals/shared";
import { ConflictError, errorText, NotFoundError, parseInput, ValidationError } from "../errors";
import { isSandbox, systemOrgContext, userNameMap, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { checkRateLimit } from "../webforms/rate-limit";
import { readUnsubscribeToken } from "./unsubscribe";

/** The id of the ready link in lists and addresses; it has no row and cannot be changed. */
export const DEFAULT_UNSUBSCRIBE_LINK = "default";
export const UNSUBSCRIBE_LINKS_MAX = 100;

export interface UnsubscribeLink {
  id: string;
  /** Empty for the ready link: its name follows the language of the reader. */
  name: string;
  /** Null: the page of the application. */
  pageUrl: string | null;
  /** Null: a message is shown. */
  redirectUrl: string | null;
  /** Empty: the ready text in the language of the visitor. */
  pageText: string;
  doneText: string;
  /** Null for the ready link, and when the person is gone. */
  modifiedBy: string | null;
  modifiedAt: string | null;
  revision: number;
}

export const DEFAULT_LINK: UnsubscribeLink = {
  id: DEFAULT_UNSUBSCRIBE_LINK,
  name: "",
  pageUrl: null,
  redirectUrl: null,
  pageText: "",
  doneText: "",
  modifiedBy: null,
  modifiedAt: null,
  revision: 0,
};

/** An address a visitor may be sent to: a page of the web and nothing else. */
export function isPageAddress(value: string): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: an address has none of these.
  if (value.length > 2000 || /[\u0000-\u0020\u007f\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return (
      /^https?:\/\//i.test(value) &&
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      (url.hostname.includes(".") || url.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

const address = z.string().trim().max(2000).nullable().default(null);
const text = z
  .string()
  .max(2000)
  // PostgreSQL text cannot hold this character.
  .transform((value) => value.replaceAll("\u0000", "").trim())
  .default("");
const linkSchema = z.strictObject({
  name: z
    .string()
    // biome-ignore lint/suspicious/noControlCharactersInRegex: a name is one line.
    .transform((value) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim())
    .pipe(z.string().min(1).max(100)),
  pageUrl: address,
  redirectUrl: address,
  pageText: text,
  doneText: text,
});
export type UnsubscribeLinkInput = z.input<typeof linkSchema>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const linkOf = (row: Row, names?: ReadonlyMap<string, string>): UnsubscribeLink => ({
  id: String(row.id),
  name: String(row.name),
  pageUrl: row.page_url === null ? null : String(row.page_url),
  redirectUrl: row.redirect_url === null ? null : String(row.redirect_url),
  pageText: String(row.page_text),
  doneText: String(row.done_text),
  modifiedBy: names?.get(String(row.modified_by)) ?? null,
  modifiedAt: new Date(String(row.modified_at)).toISOString(),
  revision: Number(row.revision),
});

/** Links of messages through which people leave the mailings. Who may change them, the caller says. */
export class UnsubscribeLinkStore {
  constructor(private readonly ctx: OrgContext) {}

  async list(): Promise<UnsubscribeLink[]> {
    const names = await userNameMap(this.ctx);
    const rows = await withOrg(this.ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM unsubscribe_links
          WHERE organization_id = ${this.ctx.orgId} ORDER BY lower(name), id`),
      ),
    );
    return [DEFAULT_LINK, ...rows.map((row) => linkOf(row, names))];
  }

  /** The link of a message; one that was deleted since works like the ready one. */
  async open(id: string | null): Promise<UnsubscribeLink> {
    if (id === null || !UUID.test(id)) return DEFAULT_LINK;
    const [row] = await withOrg(this.ctx, async (tx) =>
      rowsOf(
        await tx.execute(sql`SELECT * FROM unsubscribe_links
          WHERE organization_id = ${this.ctx.orgId} AND id = ${id}`),
      ),
    );
    return row ? linkOf(row) : DEFAULT_LINK;
  }

  async create(raw: unknown): Promise<{ id: string }> {
    const input = parseInput(linkSchema, raw);
    return this.write(input, null, async (tx) => {
      const [count] = rowsOf(
        await tx.execute(sql`SELECT count(*)::int AS n FROM unsubscribe_links
          WHERE organization_id = ${this.ctx.orgId}`),
      );
      if (Number(count?.n) >= UNSUBSCRIBE_LINKS_MAX) {
        const full = errorText("unsubscribeLinksFull", "There can be at most 100 links.");
        throw new ValidationError({ name: [full] }, full, "limit");
      }
      return rowsOf(
        await tx.execute(sql`INSERT INTO unsubscribe_links (organization_id, name, page_url,
            redirect_url, page_text, done_text, created_by, modified_by)
          VALUES (${this.ctx.orgId}, ${input.name}, ${input.pageUrl}, ${input.redirectUrl},
            ${input.pageText}, ${input.doneText}, ${this.ctx.userId}, ${this.ctx.userId})
          RETURNING id`),
      )[0];
    });
  }

  async update(id: string, raw: unknown): Promise<{ id: string }> {
    const { revision, ...input } = parseInput(
      linkSchema.extend({ revision: z.number().int().positive() }),
      raw,
    );
    this.assertOwn(id);
    return this.write(input, id, async (tx) => {
      const [row] = rowsOf(
        await tx.execute(sql`UPDATE unsubscribe_links SET name = ${input.name},
            page_url = ${input.pageUrl}, redirect_url = ${input.redirectUrl},
            page_text = ${input.pageText}, done_text = ${input.doneText},
            modified_by = ${this.ctx.userId}, modified_at = now(), revision = revision + 1
          WHERE organization_id = ${this.ctx.orgId} AND id = ${id} AND revision = ${revision}
          RETURNING id`),
      );
      if (row) return row;
      const { rows } = await tx.execute(sql`SELECT 1 FROM unsubscribe_links
        WHERE organization_id = ${this.ctx.orgId} AND id = ${id}`);
      if (!rows.length) return undefined;
      throw new ConflictError(
        errorText("unsubscribeLinkChanged", "Somebody else changed this link. Reload the page."),
      );
    });
  }

  async remove(id: string): Promise<void> {
    this.assertOwn(id);
    const { rows } = await withOrg(this.ctx, (tx) =>
      tx.execute(sql`DELETE FROM unsubscribe_links
        WHERE organization_id = ${this.ctx.orgId} AND id = ${id} RETURNING id`),
    );
    if (!rows.length) throw new NotFoundError();
  }

  private assertOwn(id: string) {
    if (!UUID.test(id)) throw new NotFoundError();
  }

  /** Writes of one organization run one after the other, so two cannot take the same name. */
  private write(
    { name, pageUrl, redirectUrl }: z.output<typeof linkSchema>,
    id: string | null,
    work: (tx: Transaction) => Promise<Row | undefined>,
  ): Promise<{ id: string }> {
    const wrong = [errorText("pageAddress", "Enter a full address that starts with https://.")];
    const problems = {
      ...(pageUrl !== null && !isPageAddress(pageUrl) ? { pageUrl: wrong } : {}),
      ...(redirectUrl !== null && !isPageAddress(redirectUrl) ? { redirectUrl: wrong } : {}),
    };
    if (Object.keys(problems).length) throw new ValidationError(problems);
    return withOrg(this.ctx, async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`unsubscribe:${this.ctx.orgId}`}, 0))`,
      );
      const taken = await tx.execute(sql`SELECT 1 FROM unsubscribe_links
        WHERE organization_id = ${this.ctx.orgId} AND lower(name) = lower(${name})
          ${id ? sql`AND id <> ${id}` : sql``}`);
      if (taken.rows.length)
        throw new ValidationError({
          name: [errorText("unsubscribeLinkName", "There is already a link with this name.")],
        });
      const row = await work(tx);
      if (!row) throw new NotFoundError();
      return { id: String(row.id) };
    });
  }
}

/** What a link in a message opens. The page names the organization and never the person. */
export interface UnsubscribePage {
  orgId: string;
  organization: string;
  address: string;
  /** Null for the ready link. */
  linkId: string | null;
  link: UnsubscribeLink;
}

/** Null for a token that opens nothing and for a visitor who asks too often; both look the same. */
export async function openUnsubscribePage(
  token: unknown,
  clientHash: string,
): Promise<UnsubscribePage | null> {
  const target = readUnsubscribeToken(token);
  // What is tried out in a sandbox takes nobody out of anything (ADR 0043).
  if (!target || (await isSandbox(target.orgId))) return null;
  const ctx = systemOrgContext(target.orgId);
  return withOrg(ctx, async (tx) => {
    const [row] = rowsOf(
      await tx.execute(sql`SELECT name FROM organizations WHERE id = ${ctx.orgId}`),
    );
    if (!row) return null;
    const { allowed } = await checkRateLimit(tx, {
      orgId: ctx.orgId,
      formId: `unsubscribe-${createHash("sha256").update(String(token)).digest("base64url")}`,
      clientHash,
      isRender: true,
    });
    if (!allowed) return null;
    return {
      orgId: ctx.orgId,
      organization: String(row.name),
      address: target.address,
      linkId: target.linkId,
      link: await new UnsubscribeLinkStore(ctx).open(target.linkId),
    };
  });
}
