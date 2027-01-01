import type { OrgTransaction } from "@crm/db/tenancy";
import { isDatabaseFailure } from "../database-failure";
import {
  AppError,
  errorText,
  ForbiddenError,
  isAppError,
  NotFoundError,
  ValidationError,
} from "../errors";
import { DEFAULT_ORGANIZATION_TIME_ZONE, type FormatOptions, zonedDay } from "../format";
import { isCheckbox } from "../records/checkboxes";
import type { FieldDefinition, ModuleMetadata, RecordService } from "../records/contract";
import { LOCK_FIELD } from "../records/locking";
import { isPicklistHistoryModule } from "../records/picklist-history";
import type { OrgContext } from "../tenancy/types";
import { turnTaker } from "../turns";
import { columnHint } from "./column-format";
import { serializeCsv } from "./csv";
import {
  type DependentPlan,
  type DependentSource,
  dependentColumns,
  dependentFields,
} from "./dependents";
import { exportFields, exportRecords, exportScope } from "./export";
import { createMemoryExportFiles } from "./export-file";
import {
  createUploads,
  EXPORT_FILES_BYTES,
  EXPORT_LIST_TTL,
  HISTORY_DAYS,
  HISTORY_TTL,
  type Upload,
} from "./history";
import {
  defaultMatch,
  dependentParentIds,
  type ImportProgress,
  importable,
  importImageIds,
  importMetadata,
  isTimestampColumn,
  matchFields,
  PLAIN_NUMBERS,
  parseSourceTime,
  planDependents,
  startImport,
  validateMapping,
  writable,
} from "./import";
import { type ColumnHint, suggestedFormat, suggestMapping } from "./mapping";
import { shownCell } from "./shown-cell";
import { readSourceFile, withoutBlank } from "./source-file";
import { hasReasons, NUMBER_CELL, TEXT_CELL } from "./source-table";
import {
  createMemoryTransferStore,
  ImportTakenOverError,
  type TransferEntry,
  type TransferQuery,
} from "./store";
import type {
  Actor,
  ExportJob,
  ImportJob,
  ImportPreview,
  ImportSettings,
  TransferDependencies,
  TransferLimits,
  TransferLocale,
  TransferModule,
  TransferService,
} from "./types";
import {
  canImport,
  DEPENDENT_IMPORT_ROW_MULTIPLIER,
  englishLocale,
  IMPORT_FILE_LIMITS,
} from "./types";
import { serializeXlsx } from "./xlsx";

async function checkedMapping(
  records: RecordService,
  metadata: ModuleMetadata,
  module: TransferModule,
  upload: Upload,
  settings: ImportSettings,
): Promise<string | null> {
  const mayMapLock =
    settings.mode !== "update" &&
    settings.mapping.some(({ field }) => field === LOCK_FIELD) &&
    (await records.canImportLock?.(module));
  return validateMapping(metadata, module, upload, settings, mayMapLock);
}

export const DEFAULT_TRANSFER_LIMITS: Readonly<TransferLimits> = {
  ...IMPORT_FILE_LIMITS,
  /** A file of 5,000 rows and 500 columns fits; an archive that only unpacks to nothing does not. */
  unpackedBytes: 250_000_000,
  characters: 50_000_000,
  /** As in the reference for CSV; it has 50,000 for XLSX, which we do not offer. */
  exportRows: 200_000,
  /** A guard only: rows of 5,000 characters on average still fit. */
  exportBytes: 1_000_000_000,
  selectedIds: 500,
  partMs: 1_000,
  sharedPartMs: 250,
};
const copy = <T>(value: T): T => structuredClone(value);
/** How long a job counts as running after its process was last heard of. */
export const TRANSFER_LEASE_MS = 60_000;
const RENEW_MS = 15_000;
/** The commit was sent and its answer was lost. By name: the engine is loaded more than once. */
const isOutcomeUnknown = (error: unknown) =>
  error instanceof Error && error.name === "RecordStoreUnknownOutcomeError";
const databaseUnavailable = () =>
  new AppError(
    "database_unavailable",
    "The database could not be reached. Nothing was changed. Try again in a moment.",
  );
/** Says "try again" where the database failed and not the work. */
const answered = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    if (isAppError(error) || !isDatabaseFailure(error)) throw error;
    console.error("A transfer stopped because the database failed", error);
    throw databaseUnavailable();
  }
};
/** The name of a commit: that of one part, or of the end of the import. */
const importMark = (id: string, part?: number) =>
  part === undefined ? `import:${id}` : `import:${id}:${part}`;
/** How often an import that broke off is gone on with before it ends with what it has. */
const IMPORT_ATTEMPTS = 3;
const NO_ROWS = { created: 0, updated: 0, skipped: 0, errors: 0 };
const unconfirmed = () =>
  new AppError(
    "import_unconfirmed",
    "The connection was lost while the records were being stored. Look at the import history in a minute before you import the file again.",
  );
/** What is kept of an import in several parts, so that another process can go on with it. */
interface ImportSource {
  ctx: OrgContext;
  way: "import" | "quiet_import";
  upload: Upload;
  settings: ImportSettings;
  imageIds?: readonly string[];
  dependents?: DependentSource[];
}
/** An upload that is read back is the same as before: JSON makes an object of its cell kinds. */
const sourceText = (source: ImportSource) =>
  JSON.stringify(source, (_key, value) => (value instanceof Uint8Array ? [...value] : value));
/** An older version may have stored cells of spaces alone. */
const storedUpload = (upload: Upload): Upload => ({
  ...upload,
  rows: upload.rows.map((row) => row.map(withoutBlank)),
  ...(upload.kinds && {
    kinds: upload.kinds.map((row) => Uint8Array.from(Object.values(row))),
  }),
});
function sourceOf(text: string): ImportSource {
  const { upload, dependents, ...source } = JSON.parse(text) as ImportSource;
  return {
    ...source,
    upload: storedUpload(upload),
    ...(dependents
      ? { dependents: dependents.map((one) => ({ ...one, upload: storedUpload(one.upload) })) }
      : {}),
  };
}
/** A value of spaces alone that somebody chose for empty cells is no value, as in the file. */
const withoutBlanks = (settings: ImportSettings): ImportSettings => {
  const mapping = (items: ImportSettings["mapping"]) =>
    items.map((item) =>
      item.replaceEmptyWith === undefined
        ? item
        : { ...item, replaceEmptyWith: withoutBlank(item.replaceEmptyWith) },
    );
  return {
    ...settings,
    mapping: mapping(settings.mapping),
    defaults: settings.defaults.map((item) => ({ ...item, value: withoutBlank(item.value) })),
    ...(settings.dependents
      ? {
          dependents: settings.dependents.map((one) => ({ ...one, mapping: mapping(one.mapping) })),
        }
      : {}),
  };
};
const notUndoable = () =>
  new AppError("not_undoable", errorText("importNotUndoable", "This import cannot be undone."));

/**
 * Runs imports and exports within the request that asks for them. Their history, results and
 * files are kept by `deps.store` and `deps.files` and outlive the process.
 */
export function createTransferService(deps: TransferDependencies): TransferService {
  const limits = { ...DEFAULT_TRANSFER_LIMITS, ...deps.limits };
  for (const limit of Object.values(limits))
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("Invalid transfer budget.");
  const clock = () => deps.now?.() ?? new Date();
  const store = deps.store ?? createMemoryTransferStore();
  const files = deps.files ?? createMemoryExportFiles();
  const uploadsOf = createUploads();
  const uploadsIn = (ctx: OrgContext) => uploadsOf(ctx.orgId, clock().getTime());
  const lease = () => new Date(clock().getTime() + TRANSFER_LEASE_MS);
  /** Tells the store that the job is alive for as long as `work` takes. */
  const working = async <T>(
    ctx: OrgContext,
    kind: "import" | "export",
    id: string,
    work: () => Promise<T>,
  ): Promise<T> => {
    const timer = setInterval(() => {
      store
        .renew(ctx, kind, id, lease())
        .catch((error) => console.error("A transfer job was not renewed", error));
    }, RENEW_MS);
    timer.unref?.();
    try {
      return await work();
    } finally {
      clearInterval(timer);
    }
  };
  const actor = async (ctx: OrgContext): Promise<Actor> => {
    const member = (await deps.listActors(ctx)).find((item) => item.id === ctx.userId);
    if (!member) throw new ForbiddenError();
    return copy(member);
  };
  /** Own jobs only, unless the actor holds `admin.dataManagement`; others' jobs read as missing. */
  const queryOf = async (ctx: OrgContext, age = HISTORY_TTL): Promise<TransferQuery> => {
    const now = clock();
    return {
      now,
      since: new Date(now.getTime() - age),
      ...((await deps.canManageAll?.(ctx)) === true ? {} : { userId: ctx.userId }),
    };
  };
  const seenBy = async (ctx: OrgContext) => {
    const sees = await deps.seesJobs?.(ctx);
    return ({ module, createdBy }: ImportJob | ExportJob) => sees?.(module, createdBy.id) ?? true;
  };
  /** The people of the jobs by the names they have now. */
  const named = async <Job extends ImportJob | ExportJob>(
    ctx: OrgContext,
    jobs: readonly Job[],
  ): Promise<Job[]> => {
    if (!jobs.length) return [];
    const names =
      (await deps.userNames?.(ctx)) ??
      new Map((await deps.listActors(ctx)).map(({ id, name }) => [id, name]));
    return jobs.map((job) => ({
      ...job,
      createdBy: {
        id: job.createdBy.id,
        name: names.get(job.createdBy.id) ?? (job.createdBy.name || job.createdBy.id),
      },
    }));
  };
  /**
   * Ends an import whose process is gone or whose run failed. Its result was stored before its
   * records, so it counts exactly if the mark that was stored with the records is there. One that
   * stored some of its parts goes on in the background instead, whoever noticed it.
   */
  const settleImport = async (
    ctx: OrgContext,
    id: string,
    code: "interrupted" | "stopped",
    partial = false,
  ) => {
    if (await deps.records(ctx).unitStored?.(importMark(id))) await store.completeImport(ctx, id);
    else if (!partial) await store.failImport(ctx, id, code);
    else
      void goOn(ctx, id).catch((error) => {
        if (!(error instanceof ImportTakenOverError))
          console.error("An interrupted import did not go on", error);
      });
  };
  /**
   * Takes the rows of an import into the records. Other writes of the organization wait while a
   * part is stored, so a long import has several: each is stored whole or not at all, together
   * with how far the import is, and those who waited have their turn before the next. `stored`
   * counts the parts, also for a caller who hears of a failure.
   */
  const takeRows = async (
    { ctx, way, upload, settings, dependents, imageIds }: ImportSource,
    job: ImportJob,
    metadata: ModuleMetadata,
    matchField: string | null,
    stored: { parts: number },
    plans: readonly DependentPlan[],
    before?: { attempt: number; progress?: ImportProgress },
  ): Promise<void> => {
    const records = deps.records(ctx, way);
    const run = await startImport(
      ctx,
      records,
      deps,
      upload,
      copy(settings),
      metadata,
      matchField,
      job,
      await localeOf(ctx),
      before?.progress,
      plans,
    );
    const attempt = before?.attempt ?? 0;
    // Whoever goes on reads the rights of the person again.
    const { accessVersion: _version, ...who } = ctx;
    let done = false;
    let asked = 0;
    // Starts where the last part ended each time: it runs again when another process wrote meanwhile.
    const work = async () => {
      run.reset();
      let began: number | undefined;
      // As long as the others took before it was its turn: with many of them it would never end.
      const waited = performance.now() - asked;
      const shared = Math.min(limits.partMs, Math.max(limits.sharedPartMs, waited));
      done = await run.take(() => {
        // What the first row had to look up for all of them is not the time of the rows.
        began ??= performance.now();
        const took = performance.now() - began;
        return took >= limits.partMs || (took >= shared && records.othersWait?.() === true);
      });
      const { createdIds, refused } = done ? run.finish() : { createdIds: [] };
      if (refused) job.refusedKept = true;
      await records.markUnit?.(
        importMark(job.id, done ? undefined : stored.parts + 1),
        HISTORY_DAYS + 1,
      );
      // The last step before the records are stored, all of them or none.
      if (done && stored.parts === 0) return store.prepareImport(ctx, job, createdIds, refused);
      const progress = { part: stored.parts + 1, ...run.progress() };
      const source =
        stored.parts === 0
          ? sourceText({
              ctx: who,
              way,
              upload,
              settings,
              ...(imageIds?.length ? { imageIds } : {}),
              ...(dependents?.length ? { dependents } : {}),
            })
          : undefined;
      const keep = (tx?: OrgTransaction) => {
        const writer = { attempt, ...(tx ? { tx } : {}) };
        return done
          ? store.prepareImport(ctx, job, createdIds, refused, writer)
          : store.storePart(ctx, job.id, progress, writer, source);
      };
      if (!records.storeWithUnit?.(keep)) await keep();
    };
    while (!done) {
      asked = performance.now();
      await (records.atomically ? records.atomically(work) : work());
      run.keep();
      stored.parts++;
    }
  };
  /** Goes on with an import that broke off after some of its parts, or ends it with those. */
  const goOn = async (ctx: OrgContext, id: string): Promise<void> => {
    const claim = await store.claimImport(ctx, id, clock(), lease());
    const entry = await store.import(ctx, id, { now: clock(), since: new Date(0) });
    if (!claim || !entry) return;
    const { attempt, source } = claim;
    const { part } = claim.progress;
    const records = deps.records(ctx);
    const progress =
      (await records.unitStored?.(importMark(id, part))) === false
        ? claim.previous
        : claim.progress;
    const job: ImportJob = { ...entry.job, counts: { ...NO_ROWS }, rows: [] };
    const end = async () => {
      if (!progress) return store.failImport(ctx, id, "interrupted");
      const { counts, rows, createdIds } = progress;
      const undoable = createdIds.length > 0;
      await store.prepareImport(
        ctx,
        { ...job, counts, rows, undoable, status: "failed" },
        createdIds,
      );
      await store.completeImport(ctx, id, "incomplete");
    };
    if (source === undefined || attempt > IMPORT_ATTEMPTS) return end();
    const left = sourceOf(source);
    try {
      await working(ctx, "import", id, async () => {
        const records = deps.records(left.ctx, left.way);
        const metadata = importMetadata(await records.getModule(job.module), job.module);
        const matchField = await checkedMapping(
          records,
          metadata,
          job.module,
          left.upload,
          left.settings,
        );
        const rest = { attempt, ...(progress ? { progress } : {}) };
        const plans = planDependents(metadata, left.upload, left.dependents ?? []);
        await takeRows(left, job, metadata, matchField, { parts: part }, plans, rest);
      });
    } catch (error) {
      if (error instanceof ImportTakenOverError) throw error;
      if ((await records.unitStored?.(importMark(id))) !== true) {
        await store.releaseImport(ctx, id, attempt, clock());
        throw error;
      }
    }
    await store.completeImport(ctx, id);
  };
  const importOf = async (
    ctx: OrgContext,
    id: string,
    query: TransferQuery,
  ): Promise<ImportJob> => {
    let entry = await store.import(ctx, id, query);
    if (entry?.silent) {
      await settleImport(ctx, id, "interrupted", entry.partial);
      entry = await store.import(ctx, id, query);
    }
    if (!entry || !(await seenBy(ctx))(entry.job)) throw new NotFoundError();
    return entry.job;
  };
  const one = async <Job extends ImportJob | ExportJob>(ctx: OrgContext, job: Job): Promise<Job> =>
    (await named(ctx, [job]))[0] ?? job;
  const failSilentExports = async (ctx: OrgContext, entries: TransferEntry<ExportJob>[]) => {
    const silent = entries.filter((entry) => entry.silent).map(({ job }) => job.id);
    for (const id of silent) await store.failExport(ctx, id, "interrupted");
    if (silent.length) await files.remove(ctx.orgId, silent);
    return silent.length > 0;
  };
  /** A file is removed after the history says so: a crash in between leaves it to `clean`. */
  const loseFiles = async (
    ctx: OrgContext,
    which: Parameters<typeof store.loseFiles>[1],
    state: "missing" | "erased",
  ) => files.remove(ctx.orgId, await store.loseFiles(ctx, which, state));
  const clean = async (ctx: OrgContext) => {
    // Read first: an export that begins from now on has its entry before its file.
    const present = await files.list(ctx.orgId);
    const now = clock();
    const since = new Date(now.getTime() - EXPORT_LIST_TTL);
    const importsSince = new Date(now.getTime() - HISTORY_TTL);
    await store.expire(ctx, importsSince, since);
    // An import that broke off goes on even if nobody looks at the history.
    for (const { job, silent, partial } of await store.imports(ctx, { now, since: importsSince }))
      if (silent && partial) await settleImport(ctx, job.id, "interrupted", true);
    let entries = await store.exports(ctx, { now, since });
    if (await failSilentExports(ctx, entries)) entries = await store.exports(ctx, { now, since });
    const kept = new Set(
      entries
        .filter(({ job }) => job.status === "running" || job.file === "stored")
        .map(({ job }) => job.id),
    );
    await files.remove(
      ctx.orgId,
      present.filter((id) => !kept.has(id)),
    );
    // A restored database can name files that this server never had.
    let lost = entries.filter(({ job }) => job.file === "stored").map(({ job }) => job.id);
    if (lost.some((id) => !present.includes(id))) {
      const now = new Set(await files.list(ctx.orgId));
      lost = lost.filter((id) => !now.has(id));
      await loseFiles(ctx, { ids: lost }, "missing");
    }
  };
  const authorizeImport = async (
    ctx: OrgContext,
    module: TransferModule,
    mode: "add" | "update" | "both",
  ) => {
    if (mode !== "update") await deps.authorize(ctx, module, "create");
    if (mode !== "add") await deps.authorize(ctx, module, "update");
  };
  const localeOf = async (ctx: OrgContext): Promise<TransferLocale> =>
    (await deps.locale?.(ctx)) ?? englishLocale;
  const requireImportModule = (module: TransferModule) => {
    if (!canImport(module))
      throw new ValidationError({ module: ["Import is not supported for this module."] });
  };
  const assertHistoryImport = async (records: RecordService, module: TransferModule) => {
    if (isPicklistHistoryModule(module) && !(await records.canImportHistory?.(module)))
      throw new ForbiddenError(undefined, "permission_denied");
  };
  /** The columns a file usually has, with one row as an example. */
  const sample = async (ctx: OrgContext, module: TransferModule) => {
    requireImportModule(module);
    await actor(ctx);
    await deps.authorize(ctx, module, "read");
    const metadata = await deps.records(ctx).getModule(module);
    const locale = await localeOf(ctx);
    const fields = metadata.fields
      .filter(writable)
      .filter(
        (field) =>
          field.required ||
          ["Email", "Phone", "First_Name", "Company", "Note_Title", "Note_Content"].includes(
            field.apiName,
          ),
      );
    return {
      headers: fields.map((field) => locale.fieldLabel(module, field)),
      row: fields.map(sampleValue),
    };
  };
  const service: TransferService = {
    async previewImport(ctx, module, file) {
      requireImportModule(module);
      await actor(ctx);
      // A mode is not chosen yet: either import action allows a preview.
      try {
        await deps.authorize(ctx, module, "create");
      } catch (error) {
        if (!isAppError(error) || error.code !== "forbidden") throw error;
        await deps.authorize(ctx, module, "update");
      }
      if (file.bytes.byteLength > limits.fileBytes)
        throw new AppError("file_too_large", "The file exceeds the upload budget.");
      const records = deps.records(ctx);
      await assertHistoryImport(records, module);
      const metadata = importMetadata(await records.getModule(module), module);
      const locale = await localeOf(ctx);
      const dependent =
        file.dependentField === undefined
          ? undefined
          : dependentFields(metadata, module).find(
              ({ apiName }) => apiName === file.dependentField,
            );
      if (file.dependentField !== undefined && !dependent)
        throw new AppError(
          "mapping_system_field",
          errorText("chooseWritableFields", "Choose writable fields."),
        );
      const canLock =
        !dependent &&
        metadata.fields.some(({ apiName }) => apiName === LOCK_FIELD) &&
        (await records.canImportLock?.(module));
      const definitions = dependent
        ? dependentColumns(module, dependent).filter(writable)
        : metadata.fields.filter(
            (field) => importable(field) && (field.apiName !== LOCK_FIELD || canLock),
          );
      const fields: ImportPreview["fields"] = definitions.map((field) => {
        const label = locale.fieldLabel(module, field);
        const aliases = [field.label, ...locale.fieldAliases(module, field)].filter(
          (name, index, all) =>
            name !== label && name !== field.apiName && all.indexOf(name) === index,
        );
        const synonyms = locale.fieldSynonyms?.(module, field) ?? [];
        return {
          apiName: field.apiName,
          label,
          ...(synonyms.length ? { synonyms } : {}),
          required: field.required && !isCheckbox(field),
          type: field.dataType,
          ...(aliases.length ? { aliases } : {}),
          ...(field.picklist?.length && field.dataType === "picklist"
            ? {
                options: field.picklist.map((option) => ({
                  value: option.storedValue,
                  label: locale.optionLabel?.(module, field, option) ?? option.displayValue,
                })),
              }
            : {}),
        };
      });
      const source = await readSourceFile(
        module,
        file,
        dependent
          ? { ...limits, importRows: limits.importRows * DEPENDENT_IMPORT_ROW_MULTIPLIER }
          : // The rows that were not taken come back with a column more, which says why.
            { ...limits, columns: limits.columns + 1 },
        fields,
        !dependent,
      );
      if (source.headers.length > limits.columns && !hasReasons(source))
        throw new AppError("too_many_columns", "Too many columns.");
      if (dependent)
        fields.push({
          apiName: "id",
          ...(locale.lineIdAliases?.length ? { aliases: [...locale.lineIdAliases] } : {}),
          label: locale.lineIdLabel ?? "Line ID",
          required: false,
          type: "text",
        });
      const usual: FormatOptions = (await deps.numberFormat?.(ctx)) ?? PLAIN_NUMBERS;
      const turn = turnTaker();
      const columns: ColumnHint[] = [];
      for (const column of source.headers.keys()) {
        const wait = turn();
        if (wait) await wait;
        columns.push(
          columnHint(source, column, usual, (text) => parseSourceTime(text, "UTC") !== null),
        );
      }
      const { headers, rows, kinds, lines, mapping, ...about } = source;
      const typeOf = new Map(fields.map((field) => [field.apiName, field.type]));
      const suggested =
        mapping?.map((field, column) => ({ column, field })) ??
        suggestMapping(
          headers,
          dependent
            ? [
                ...fields.filter(({ apiName }) => apiName !== "id"),
                {
                  apiName: "$parent",
                  label: "Parent ID",
                  type: "text",
                  aliases: locale.parentIdAliases ?? [],
                },
              ]
            : fields,
          dependent
            ? ["Line ID", ...(locale.lineIdAliases ?? [])]
            : [englishLocale.recordIdLabel, locale.recordIdLabel],
        );
      const uploadId = crypto.randomUUID();
      const uploads = uploadsIn(ctx);
      const related = [...uploads.values()].filter(
        (upload) => !!upload.dependentField === !!dependent,
      );
      const keep = dependent ? 12 : 5;
      for (const { id: oldest } of related.slice(0, Math.max(0, related.length - keep + 1)))
        uploads.delete(oldest);
      uploads.set(uploadId, {
        id: uploadId,
        userId: ctx.userId,
        module,
        fileName: file.name.replaceAll("\u0000", "").slice(0, 500),
        ...(dependent ? { dependentField: dependent.apiName } : {}),
        headers,
        rows,
        ...(kinds ? { kinds } : {}),
        ...(lines ? { lines } : {}),
        at: clock().getTime(),
      });
      const assignmentRules = await deps.assignmentRules?.(ctx, module);
      const sampleOf = (type?: string) =>
        rows
          .slice(0, 5)
          .map((row, index) =>
            row.map((text, column) =>
              shownCell(text, kinds?.[index]?.[column] ?? TEXT_CELL, usual, type).slice(0, 200),
            ),
          );
      return copy({
        ...(assignmentRules?.length ? { assignmentRules } : {}),
        uploadId,
        fileName: file.name,
        charset: file.charset,
        ...about,
        headers,
        sampleRows: sampleOf(),
        ...(kinds?.slice(0, 5).some((row) => row.includes(NUMBER_CELL))
          ? { sampleTexts: sampleOf("text") }
          : {}),
        rowCount: rows.length,
        columns,
        ...(dependent
          ? { parentColumn: suggested.find(({ field }) => field === "$parent")?.column ?? null }
          : {}),
        suggestedMapping: suggested.map(({ column, field }) => {
          if (field === "$parent") return { column, field: null };
          const type = field === null ? undefined : typeOf.get(field);
          if (type === "picklist" && isTimestampColumn(rows, column))
            return { column, field: null };
          const format = suggestedFormat(type, columns[column]);
          return { column, field, ...(format ? { format } : {}) };
        }),
        fields,
        matchFields: dependent ? [] : matchFields(metadata, module, locale),
        defaultMatchField: defaultMatch(module),
      });
    },
    async runImport(ctx, module, uploadId, chosen) {
      const settings = withoutBlanks(chosen);
      requireImportModule(module);
      const createdBy = await actor(ctx);
      await authorizeImport(ctx, module, settings.mode);
      const uploads = uploadsIn(ctx);
      const upload = uploads.get(uploadId);
      if (
        !upload ||
        upload.userId !== ctx.userId ||
        upload.module !== module ||
        upload.dependentField
      )
        throw new AppError("upload_expired", errorText("uploadAgain", "Upload again to continue."));
      const way = settings.triggerAutomation === false ? "quiet_import" : "import";
      const records = deps.records(ctx, way);
      await assertHistoryImport(records, module);
      const metadata = importMetadata(await records.getModule(module), module);
      const matchField = await checkedMapping(records, metadata, module, upload, settings);
      const dependentUploads = (settings.dependents ?? []).map((mapping) => {
        const file = uploads.get(mapping.uploadId);
        if (!file || file.userId !== ctx.userId || file.module !== module || !file.dependentField)
          throw new AppError(
            "upload_expired",
            errorText("uploadAgain", "Upload again to continue."),
          );
        return { upload: file, settings: mapping };
      });
      const parentIds = dependentUploads.some(({ settings }) => settings.mainColumn === null)
        ? await dependentParentIds(
            records,
            upload,
            settings,
            metadata,
            matchField,
            (await deps.numberFormat?.(ctx)) ?? PLAIN_NUMBERS,
          )
        : undefined;
      const dependents = dependentUploads.map((source) => ({
        ...source,
        ...(source.settings.mainColumn === null && parentIds ? { parentIds } : {}),
      }));
      const plans = planDependents(metadata, upload, dependents);
      // Claim once after asynchronous preflight, preventing concurrent reuse.
      if (
        uploadsIn(ctx).get(uploadId) !== upload ||
        dependents.some(({ upload: file }) => uploads.get(file.id) !== file)
      )
        throw new AppError("upload_expired", errorText("uploadAgain", "Upload again to continue."));
      uploads.delete(uploadId);
      for (const { upload: file } of dependents) uploads.delete(file.id);
      const job: ImportJob = {
        id: crypto.randomUUID(),
        module,
        // A name a text column accepts.
        fileName: upload.fileName.replaceAll("\u0000", "").slice(0, 500),
        createdBy,
        createdAt: clock().toISOString(),
        status: "running",
        counts: { created: 0, updated: 0, skipped: 0, errors: 0 },
        undoable: false,
        rows: [],
      };
      const imageIds = importImageIds(metadata, upload, settings);
      await store.addImport(ctx, job, lease(), imageIds);
      const parts = { parts: 0 };
      try {
        // Refused rows are reported; a failure keeps none of the rows of its part.
        await working(ctx, "import", job.id, () =>
          takeRows(
            { ctx, way, upload, settings: copy(settings), dependents, imageIds },
            job,
            metadata,
            matchField,
            parts,
            plans,
          ),
        );
      } catch (error) {
        // Somebody took this process for dead and does the rest.
        if (error instanceof ImportTakenOverError) throw unconfirmed();
        const notStored = (failure: unknown) =>
          console.error("The end of an import was not stored", failure);
        const partial = parts.parts > 0;
        if (isAppError(error) && !partial) {
          await settleImport(ctx, job.id, "stopped").catch(notStored);
          throw error;
        }
        const unknown = isOutcomeUnknown(error);
        let stored = false;
        try {
          stored = (await deps.records(ctx).unitStored?.(importMark(job.id))) ?? false;
          if (stored) await store.completeImport(ctx, job.id);
          else if (partial) {
            // What it stored stays, and the rest follows in the background.
            await store.releaseImport(ctx, job.id, 0, clock());
            await settleImport(ctx, job.id, "stopped", true);
          }
          // A lost commit may still arrive: only the end of the lease tells that it did not.
          else if (!unknown) await store.failImport(ctx, job.id, "stopped");
        } catch (failure) {
          notStored(failure);
        }
        if (stored) return copy(job);
        if (unknown || partial) {
          console.error("The outcome of an import is unknown", error);
          throw unconfirmed();
        }
        // Nothing was stored, so the same file can be tried again.
        if (isDatabaseFailure(error)) {
          const waiting = uploadsIn(ctx);
          waiting.set(uploadId, upload);
          for (const { upload: file } of dependents) waiting.set(file.id, file);
        }
        throw error;
      }
      // The records are stored: should this fail, the next look at the history repeats it.
      await store
        .completeImport(ctx, job.id)
        .catch((failure) => console.error("The end of an import was not stored", failure));
      return copy(job);
    },
    async listImports(ctx) {
      await actor(ctx);
      const query = await queryOf(ctx);
      let entries = await store.imports(ctx, query);
      const silent = entries.filter((entry) => entry.silent);
      for (const { job, partial } of silent)
        await settleImport(ctx, job.id, "interrupted", partial);
      if (silent.length) entries = await store.imports(ctx, query);
      return named(ctx, entries.map(({ job }) => job).filter(await seenBy(ctx)));
    },
    async getImport(ctx, id) {
      await actor(ctx);
      return one(ctx, await importOf(ctx, id, await queryOf(ctx)));
    },
    async refusedRows(ctx, id) {
      await actor(ctx);
      const query = await queryOf(ctx);
      await importOf(ctx, id, query);
      const refused = await store.refusedRows(ctx, id, query);
      if (!refused)
        throw new NotFoundError(
          errorText("importRowsGone", "The rows of this import are not kept any more."),
        );
      return refused;
    },
    async previewUndo(ctx, id) {
      await actor(ctx);
      const job = await importOf(ctx, id, await queryOf(ctx));
      if (!job.undoable) throw notUndoable();
      await deps.authorize(ctx, job.module, "delete");
      const createdIds = await store.createdIds(ctx, id);
      const effect =
        createdIds && (await deps.records(ctx).previewImportUndo?.(job.module, id, createdIds));
      if (!effect) throw notUndoable();
      return effect;
    },
    async undoImport(ctx, id, confirmed) {
      await actor(ctx);
      const query = await queryOf(ctx);
      const job = await importOf(ctx, id, query);
      if (!job.undoable) throw notUndoable();
      await deps.authorize(ctx, job.module, "delete");
      // One undo at a time. A process that dies here leaves the claim to run out.
      const createdIds = await store.claimUndo(ctx, id, clock(), lease());
      if (!createdIds) throw notUndoable();
      const records = deps.records(ctx);
      const undo = async () => {
        // The writes of others came first, and the right may have been taken away meanwhile.
        await deps.authorize(ctx, job.module, "delete");
        // Counted here, where no other write comes in between until all of it is deleted.
        const effect = await records.previewImportUndo?.(job.module, id, createdIds);
        if (!effect) throw notUndoable();
        if (
          confirmed === undefined
            ? effect.related.length || effect.hidden
            : confirmed !== effect.fingerprint
        )
          throw new AppError(
            "undo_unconfirmed",
            confirmed === undefined
              ? errorText(
                  "undoTakesOthers",
                  "Undoing this import would also delete records that were not in the file. Nothing was deleted. Look at what goes with them and confirm it.",
                )
              : errorText(
                  "undoChanged",
                  "The records to be deleted have changed since they were counted. Nothing was deleted. Check the new numbers and confirm again.",
                ),
          );
        if (isPicklistHistoryModule(job.module)) {
          if (!records.undoImportedHistory) throw notUndoable();
          await records.undoImportedHistory(job.module, id, createdIds);
          return;
        }
        const turn = turnTaker();
        for (const recordId of createdIds) {
          const wait = turn();
          if (wait) {
            await wait;
            // The same while others worked, as during an import.
            await deps.authorize(ctx, job.module, "delete");
          }
          try {
            await records.get(job.module, recordId);
            await records.delete(job.module, [recordId], { importJobId: id });
          } catch (error) {
            // Already gone: by hand, or by an undo that was cut off.
            if (!isAppError(error) || error.code !== "not_found") throw error;
          }
        }
      };
      let undone = false;
      try {
        await working(ctx, "import", id, () =>
          records.atomically ? records.atomically(undo) : undo(),
        );
        undone = true;
      } finally {
        await store.endUndo(ctx, id, undone);
      }
      return one(ctx, await importOf(ctx, id, query));
    },
    async runExport(ctx, request) {
      if (request.module === "Notes")
        throw new ValidationError({ module: ["Export is not supported for this module."] });
      const createdBy = await actor(ctx);
      await deps.authorize(ctx, request.module, "export");
      const records = deps.records(ctx, "export");
      const metadata = await records.getModule(request.module);
      const fields = exportFields(metadata.fields, request);
      const now = clock();
      const locale = await localeOf(ctx);
      const timeZone = (await deps.timeZone?.(ctx)) ?? DEFAULT_ORGANIZATION_TIME_ZONE;
      const numberFormat = await deps.numberFormat?.(ctx);
      const { module, ...asked } = request;
      const job: ExportJob = {
        id: crypto.randomUUID(),
        module,
        scope: await exportScope(records, request, metadata),
        // A selection that is refused for its size is not worth keeping.
        request: copy(
          request.ids && request.ids.length > limits.selectedIds
            ? { fields: request.fields }
            : asked,
        ),
        createdBy,
        createdAt: now.toISOString(),
        status: "running",
        rowCount: 0,
        fileName: `${locale.moduleLabel?.(module) ?? module}_${zonedDay(now, timeZone)}.csv`,
        file: "none",
      };
      await store.addExport(
        ctx,
        job,
        fields.map((field) => field.apiName),
        lease(),
      );
      const writer = await files.create(ctx.orgId, job.id).catch(async (error) => {
        await store
          .failExport(ctx, job.id, "stopped")
          .catch((failure) => console.error("The end of an export was not stored", failure));
        throw error;
      });
      try {
        const result = await working(ctx, "export", job.id, async () => {
          const written = await exportRecords(
            records,
            request,
            fields,
            limits,
            {
              locale,
              timeZone,
              ...(numberFormat ? { numberFormat } : {}),
              actors: await deps.listActors(ctx),
            },
            writer,
          );
          await deps.authorize(ctx, module, "export");
          return written;
        });
        const over = await store.completeExport(
          ctx,
          job.id,
          { rowCount: result.rowCount, bytes: result.file.storedBytes },
          EXPORT_FILES_BYTES,
        );
        if (!over) {
          await writer.abort();
          return { ...copy(job), status: "failed", code: "erased" };
        }
        await files
          .remove(ctx.orgId, over)
          .catch((error) => console.error("An export file was not removed", error));
        return { ...copy(job), status: "completed", rowCount: result.rowCount, file: "stored" };
      } catch (error) {
        await writer.abort();
        if (isAppError(error) && error.code === "export_too_large") {
          await store.failExport(ctx, job.id, "export_too_large");
          return { ...copy(job), status: "failed", code: "export_too_large" };
        }
        // What was refused never was an export; anything else is one that broke off.
        await (isAppError(error)
          ? store.removeExport(ctx, job.id)
          : store.failExport(ctx, job.id, "stopped")
        ).catch((failure) => console.error("The end of an export was not stored", failure));
        throw error;
      }
    },
    async listExports(ctx) {
      await actor(ctx);
      const query = await queryOf(ctx, EXPORT_LIST_TTL);
      let entries = await store.exports(ctx, query);
      if (await failSilentExports(ctx, entries)) entries = await store.exports(ctx, query);
      const seen = entries.map(({ job }) => job).filter(await seenBy(ctx));
      const old = query.now.getTime() - HISTORY_TTL;
      return named(
        ctx,
        // Between two runs of `clean` a file can be older than its time.
        seen.map((job) =>
          job.file === "stored" && Date.parse(job.createdAt) <= old
            ? { ...job, file: "expired" }
            : job,
        ),
      );
    },
    async downloadExport(ctx, id) {
      await actor(ctx);
      const entry = await store.export(ctx, id, await queryOf(ctx));
      if (!entry || !(await seenBy(ctx))(entry.job)) throw new NotFoundError();
      const { job, columns } = entry;
      await deps.authorize(ctx, job.module, "export");
      const metadata = await deps.records(ctx, "export").getModule(job.module);
      // The columns that were written, not those the request would give today.
      exportFields(metadata.fields, { module: job.module, fields: { include: columns } });
      const body = job.file === "stored" ? await files.open(ctx.orgId, id) : undefined;
      if (!body) {
        if (job.file === "stored") await loseFiles(ctx, { ids: [id] }, "missing");
        throw new NotFoundError(
          errorText("exportFileGone", "The file of this export is not kept any more."),
        );
      }
      return { fileName: job.fileName, body };
    },
    clean,
    async eraseExportFiles(ctx, modules) {
      if (!modules.length) return;
      await store.loseRefusedRows(ctx, modules);
      await loseFiles(ctx, { modules }, "erased");
    },
    async sampleCsv(ctx, module) {
      const { headers, row } = await sample(ctx, module);
      return { fileName: `${module}_Sample.csv`, body: serializeCsv(headers, [row]) };
    },
    async sampleXlsx(ctx, module) {
      const { headers, row } = await sample(ctx, module);
      return {
        fileName: `${module}_Sample.xlsx`,
        body: serializeXlsx(module, [{ cells: headers, bold: true }, { cells: row }]),
      };
    },
  };
  return {
    ...service,
    previewImport: (...args) => answered(() => service.previewImport(...args)),
    runImport: (...args) => answered(() => service.runImport(...args)),
    undoImport: (...args) => answered(() => service.undoImport(...args)),
    runExport: (...args) => answered(() => service.runExport(...args)),
  };
}
function sampleValue(field: FieldDefinition): string {
  if (field.picklist) return field.picklist[0]?.storedValue ?? "";
  if (field.dataType === "email") return "example@example.test";
  if (field.dataType === "date") return "2026-01-01";
  if (field.dataType === "datetime") return "2026-01-01T12:00:00Z";
  if (field.dataType === "boolean") return "false";
  if (["currency", "double", "integer", "bigint"].includes(field.dataType)) return "1";
  if (["lookup", "ownerlookup", "multi_module_lookup"].includes(field.dataType)) return "";
  return "Example";
}
