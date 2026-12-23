import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  AppError,
  errorText,
  ForbiddenError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "../errors";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { zip } from "../transfer/xlsx";
import { readTranslationArchive } from "./archive";
import {
  planTranslations,
  readTranslationFile,
  type TranslationChange,
  writeTranslationFile,
} from "./file";
import {
  DETAIL_LIMIT,
  EXPORT_SCOPES,
  HISTORY_DAYS,
  type NameCatalogue,
  type StoredTranslations,
  TRANSLATION_LANGUAGES,
  type Translation,
  type TranslationImport,
  type TranslationImportDetails,
  type TranslationLanguage,
  type TranslationSetup,
} from "./model";

const languageInput = z.enum(TRANSLATION_LANGUAGES);
const scopeInput = z.enum(EXPORT_SCOPES);
const json = (value: unknown) => sql`${JSON.stringify(value)}::jsonb`;

/** Catalogue of the names in one language; asked for only after the permission is checked. */
export type CatalogueReader = (
  ctx: OrgContext,
  language: TranslationLanguage,
) => Promise<NameCatalogue>;

/** The administrator profile only, as in the reference; its membership role is `admin`. */
async function requireAdministrator(tx: Transaction, ctx: OrgContext): Promise<void> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM memberships
    WHERE organization_id = ${ctx.orgId} AND user_id = ${ctx.userId} AND role = 'admin'`);
  if (!rows.length) throw new ForbiddenError(undefined, "permission_denied");
}
const asAdministrator = <T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> =>
  withOrg(ctx, async (tx) => {
    await requireAdministrator(tx, ctx);
    return work(tx);
  });

const missingLanguage = () =>
  new NotFoundError(errorText("translationLanguageMissing", "Add this language first."));

async function storedNames(
  tx: Transaction,
  ctx: OrgContext,
  language: TranslationLanguage,
  lock = false,
): Promise<StoredTranslations> {
  const { rows } = await tx.execute(sql`
    SELECT names FROM translation_languages
    WHERE organization_id = ${ctx.orgId} AND language = ${language} ${lock ? sql`FOR UPDATE` : sql``}`);
  const [row] = rows;
  if (!row) throw missingLanguage();
  return row.names as StoredTranslations;
}

const importOf = (row: Record<string, unknown>): TranslationImport => ({
  id: String(row.id),
  language: String(row.language),
  fileName: String(row.file_name),
  importedBy: String(row.imported_by),
  importedAt: new Date(row.imported_at as string).toISOString(),
  added: Number(row.added),
  updated: Number(row.updated),
  removed: Number(row.removed),
  skipped: Number(row.unchanged) + Number(row.gone_count),
  undoneBy: row.undone_by === null ? null : String(row.undone_by),
  undoneAt: row.undone_at === null ? null : new Date(row.undone_at as string).toISOString(),
});
const recent = sql`imported_at > now() - make_interval(days => ${HISTORY_DAYS})`;

export function getTranslationSetup(ctx: OrgContext): Promise<TranslationSetup> {
  return asAdministrator(ctx, async (tx) => {
    const settings = await tx.execute(
      sql`SELECT enabled FROM translation_settings WHERE organization_id = ${ctx.orgId}`,
    );
    const languages = await tx.execute(sql`
      SELECT language, active, (SELECT count(*) FROM jsonb_object_keys(names)) AS translated
      FROM translation_languages WHERE organization_id = ${ctx.orgId} ORDER BY added_at, language`);
    const imports = await tx.execute(sql`
      SELECT id, language, file_name, imported_by, imported_at, added, updated, removed, unchanged,
        jsonb_array_length(gone) AS gone_count, undone_by, undone_at
      FROM translation_imports WHERE organization_id = ${ctx.orgId} AND ${recent}
      ORDER BY imported_at DESC, id LIMIT 200`);
    return {
      enabled: settings.rows[0]?.enabled === true,
      languages: languages.rows.map((row) => ({
        language: row.language as TranslationLanguage,
        active: row.active === true,
        translated: Number(row.translated),
      })),
      imports: imports.rows.map(importOf),
    };
  });
}

/** Turning translations off keeps the languages and every translation. */
export async function setTranslationsEnabled(ctx: OrgContext, enabled: boolean): Promise<void> {
  const value = parseInput(z.boolean(), enabled);
  return asAdministrator(ctx, async (tx) => {
    await tx.execute(sql`
      INSERT INTO translation_settings (organization_id, enabled, updated_by)
      VALUES (${ctx.orgId}, ${value}, ${ctx.userId})
      ON CONFLICT (organization_id) DO UPDATE SET enabled = excluded.enabled,
        updated_by = excluded.updated_by, updated_at = now()`);
  });
}

async function requireEnabled(tx: Transaction, ctx: OrgContext): Promise<void> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM translation_settings
    WHERE organization_id = ${ctx.orgId} AND enabled FOR SHARE`);
  if (!rows.length)
    throw new ValidationError(
      {},
      errorText("translationsOff", "Turn the translation settings on first."),
    );
}

export async function addTranslationLanguage(ctx: OrgContext, value: string): Promise<void> {
  const language = parseInput(languageInput, value);
  return asAdministrator(ctx, async (tx) => {
    await requireEnabled(tx, ctx);
    // Adding it twice, from two open pages, is the same wish.
    await tx.execute(sql`
      INSERT INTO translation_languages (organization_id, language, added_by)
      VALUES (${ctx.orgId}, ${language}, ${ctx.userId}) ON CONFLICT DO NOTHING`);
  });
}

export async function setTranslationLanguageActive(
  ctx: OrgContext,
  value: string,
  active: boolean,
): Promise<void> {
  const language = parseInput(languageInput, value);
  const on = parseInput(z.boolean(), active);
  return asAdministrator(ctx, async (tx) => {
    const { rowCount } = await tx.execute(sql`
      UPDATE translation_languages SET active = ${on}
      WHERE organization_id = ${ctx.orgId} AND language = ${language}`);
    if (!rowCount) throw missingLanguage();
  });
}

/** Removes the language with all its translations; the history keeps what was imported. */
export async function removeTranslationLanguage(ctx: OrgContext, value: string): Promise<void> {
  const language = parseInput(languageInput, value);
  return asAdministrator(ctx, async (tx) => {
    const { rowCount } = await tx.execute(sql`
      DELETE FROM translation_languages
      WHERE organization_id = ${ctx.orgId} AND language = ${language}`);
    if (!rowCount) throw missingLanguage();
  });
}

/** One text file for one language, or an archive with the files of all of them. */
export async function exportTranslations(
  ctx: OrgContext,
  input: { language: string; scope: string },
  catalogue: CatalogueReader,
): Promise<{ fileName: string; type: string; content: string | Uint8Array }> {
  const scope = parseInput(scopeInput, input.scope);
  const only = input.language === "all" ? null : parseInput(languageInput, input.language);
  const stored = await asAdministrator(ctx, async (tx) => {
    const { rows } = await tx.execute(sql`
      SELECT language, names FROM translation_languages
      WHERE organization_id = ${ctx.orgId} ${only ? sql`AND language = ${only}` : sql``}
      ORDER BY added_at, language`);
    return rows as { language: TranslationLanguage; names: StoredTranslations }[];
  });
  if (!stored.length) throw missingLanguage();
  const files: { name: string; text: string }[] = [];
  for (const { language, names } of stored)
    files.push({
      name: `translations_${language}.txt`,
      text: writeTranslationFile(language, scope, await catalogue(ctx, language), names),
    });
  const [first] = files;
  return only && first
    ? { fileName: first.name, type: "text/plain; charset=utf-8", content: first.text }
    : { fileName: "translations.zip", type: "application/zip", content: zip(files) };
}

/** Applies a file, or all files of an archive, in one transaction: everything or nothing. */
export async function importTranslations(
  ctx: OrgContext,
  upload: { fileName: string; bytes: Uint8Array },
  catalogue: CatalogueReader,
): Promise<TranslationImport[]> {
  await asAdministrator(ctx, async () => {});
  const fileName = upload.fileName.trim().slice(-255);
  const archive = /\.zip$/i.test(fileName);
  if (!archive && !/\.txt$/i.test(fileName))
    throw new ValidationError({
      file: [errorText("translationFileType", "Choose a .txt or .zip file.")],
    });
  const files = (archive ? readTranslationArchive(upload.bytes) : [{ bytes: upload.bytes }]).map(
    (file) => readTranslationFile(file.bytes, "name" in file ? file.name : undefined),
  );
  if (new Set(files.map((file) => file.language)).size !== files.length)
    throw new ValidationError({
      file: [errorText("translationArchiveTwice", "The archive has two files for one language.")],
    });
  const catalogues = await Promise.all(files.map((file) => catalogue(ctx, file.language)));
  return asAdministrator(ctx, async (tx) => {
    await requireEnabled(tx, ctx);
    const done: TranslationImport[] = [];
    for (const [index, file] of files.entries()) {
      const before = await storedNames(tx, ctx, file.language, true);
      const plan = planTranslations(file, catalogues[index] as NameCatalogue, before);
      await writeNames(tx, ctx, file.language, before, plan.changes);
      const { rows } = await tx.execute(sql`
        INSERT INTO translation_imports
          (organization_id, language, file_name, imported_by, changes, added, updated, removed,
           unchanged, gone)
        VALUES (${ctx.orgId}, ${file.language}, ${fileName}, ${ctx.userId}, ${json(plan.changes)},
          ${plan.added}, ${plan.updated}, ${plan.removed}, ${plan.unchanged}, ${json(plan.gone)})
        RETURNING *, jsonb_array_length(gone) AS gone_count`);
      done.push(importOf(rows[0] as Record<string, unknown>));
    }
    await tx.execute(sql`
      DELETE FROM translation_imports WHERE organization_id = ${ctx.orgId} AND NOT (${recent})`);
    return done;
  });
}

async function writeNames(
  tx: Transaction,
  ctx: OrgContext,
  language: TranslationLanguage,
  before: StoredTranslations,
  changes: Readonly<Record<string, TranslationChange>>,
): Promise<void> {
  const entries = Object.entries(changes);
  if (!entries.length) return;
  const names = new Map(Object.entries(before));
  for (const [key, [, after]] of entries)
    if (after) names.set(key, after);
    else names.delete(key);
  await tx.execute(sql`
    UPDATE translation_languages SET names = ${json(Object.fromEntries(names))}
    WHERE organization_id = ${ctx.orgId} AND language = ${language}`);
}

const importId = z.uuid();
async function importRow(tx: Transaction, ctx: OrgContext, value: string, lock = false) {
  const id = parseInput(importId, value);
  const { rows } = await tx.execute(sql`
    SELECT language, changes, gone, undone_at FROM translation_imports
    WHERE organization_id = ${ctx.orgId} AND id = ${id} AND ${recent} ${lock ? sql`FOR UPDATE` : sql``}`);
  const [row] = rows;
  if (!row) throw new NotFoundError();
  return row as {
    language: TranslationLanguage;
    changes: Record<string, TranslationChange>;
    gone: string[];
    undone_at: unknown;
  };
}

export async function getTranslationImport(
  ctx: OrgContext,
  id: string,
): Promise<TranslationImportDetails> {
  return asAdministrator(ctx, async (tx) => {
    const { changes, gone } = await importRow(tx, ctx, id);
    const details: TranslationImportDetails = {
      added: [],
      updated: [],
      removed: [],
      gone: gone.slice(0, DETAIL_LIMIT),
    };
    const add = <T>(list: T[], item: T) => {
      if (list.length < DETAIL_LIMIT) list.push(item);
    };
    for (const [key, [before, after]] of Object.entries(changes))
      if (before && after) add(details.updated, { key, before: before[1], text: after[1] });
      else if (after) add(details.added, { key, text: after[1] });
      else if (before) add(details.removed, { key, before: before[1] });
    return details;
  });
}

const same = (a: Translation | null, b: Translation | null) =>
  a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1]);

/**
 * Gives every name the text it had before the import. A name that a later import changed again
 * keeps that newer text; `kept` counts those.
 */
export async function undoTranslationImport(
  ctx: OrgContext,
  id: string,
): Promise<{ restored: number; kept: number }> {
  return asAdministrator(ctx, async (tx) => {
    const { language, changes, undone_at } = await importRow(tx, ctx, id, true);
    if (undone_at !== null)
      throw new AppError(
        "not_undoable",
        errorText("translationUndone", "This import was already undone."),
      );
    const names = await storedNames(tx, ctx, language, true);
    const back: Record<string, TranslationChange> = {};
    let kept = 0;
    for (const [key, [before, after]] of Object.entries(changes)) {
      const now = Object.hasOwn(names, key) ? (names[key] ?? null) : null;
      if (same(now, after)) back[key] = [after, before];
      else kept++;
    }
    await writeNames(tx, ctx, language, names, back);
    await tx.execute(sql`
      UPDATE translation_imports SET undone_by = ${ctx.userId}, undone_at = now()
      WHERE organization_id = ${ctx.orgId} AND id = ${id}`);
    return { restored: Object.keys(back).length, kept };
  });
}

/** The translations a process read last, each with the version of the row it came from. */
const lastRead = new Map<string, { version: string; names: StoredTranslations }>();
const MAX_LAST_READ = 20;

/**
 * What a member sees: the translations into this language, or null when they are not in use.
 * Every page asks for them and there can be tens of thousands, so an unchanged row is not read
 * again and gives the same object; the row itself says whether another process changed it.
 */
export function readNameTranslations(
  ctx: OrgContext,
  language: string,
): Promise<StoredTranslations | null> {
  return withOrg(ctx, async (tx) => {
    const row = sql`
      FROM translation_languages l
      JOIN translation_settings s ON s.organization_id = l.organization_id AND s.enabled
      WHERE l.organization_id = ${ctx.orgId} AND l.language = ${language} AND l.active`;
    const found = await tx.execute(sql`SELECT l.xmin::text AS version ${row}`);
    if (!found.rows[0]) return null;
    const key = `${ctx.orgId} ${language}`;
    const known = lastRead.get(key);
    if (known && known.version === found.rows[0].version) return known.names;
    const { rows } = await tx.execute(sql`SELECT l.xmin::text AS version, l.names ${row}`);
    if (!rows[0]) return null;
    const names = rows[0].names as StoredTranslations;
    lastRead.delete(key);
    lastRead.set(key, { version: String(rows[0].version), names });
    const [oldest] = lastRead.keys();
    if (lastRead.size > MAX_LAST_READ && oldest) lastRead.delete(oldest);
    return names;
  });
}
