import {
  AppError,
  errorText,
  ForbiddenError,
  isAppError,
  NotFoundError,
  ValidationError,
} from "../errors";
import { DEFAULT_ORGANIZATION_TIME_ZONE, zonedDay } from "../format";
import type { FieldDefinition } from "../records/contract";
import type { OrgContext } from "../tenancy/types";
import { turnTaker } from "../turns";
import { CsvError, parseCsv, serializeCsv } from "./csv";
import { exportFields, exportRecords } from "./export";
import { createHistory, newest, stored, trimExportFiles } from "./history";
import {
  allView,
  importable,
  importMetadata,
  importRows,
  isTimestampColumn,
  matchFields,
  validateMapping,
  writable,
} from "./import";
import { suggestMapping } from "./mapping";
import type {
  Actor,
  ImportJob,
  TransferDependencies,
  TransferLimits,
  TransferLocale,
  TransferModule,
  TransferService,
} from "./types";
import { canImport, englishLocale } from "./types";

export const DEFAULT_TRANSFER_LIMITS: Readonly<TransferLimits> = {
  fileBytes: 25_000_000,
  columns: 500,
  importRows: 5_000,
  /** As in the reference for CSV; it has 50,000 for XLSX, which we do not offer. */
  exportRows: 200_000,
  /** A guard only: rows of 5,000 characters on average still fit. */
  exportBytes: 1_000_000_000,
  selectedIds: 500,
};
const copy = <T>(value: T): T => structuredClone(value);
/** Bounded, process-local adapter; deliberately offers no crash recovery. */
export function createTransferService(deps: TransferDependencies): TransferService {
  const limits = { ...DEFAULT_TRANSFER_LIMITS, ...deps.limits };
  for (const limit of Object.values(limits))
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("Invalid transfer budget.");
  const clock = () => deps.now?.() ?? new Date();
  const history = createHistory();
  const state = (ctx: OrgContext) => history(ctx.orgId, clock().getTime());
  const actor = async (ctx: OrgContext): Promise<Actor> => {
    const member = (await deps.listActors(ctx)).find((item) => item.id === ctx.userId);
    if (!member) throw new ForbiddenError();
    return copy(member);
  };
  /** Own jobs only, unless the actor holds `admin.dataManagement`; others' jobs read as missing. */
  const scopeOf = async (ctx: OrgContext) => {
    const all = (await deps.canManageAll?.(ctx)) === true;
    return (job: { createdBy: Actor }) => all || job.createdBy.id === ctx.userId;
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
  return {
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
      let parsed: ReturnType<typeof parseCsv>;
      try {
        parsed = parseCsv(file.bytes, {
          charset: file.charset,
          ...(file.delimiter ? { delimiter: file.delimiter } : {}),
          maxColumns: limits.columns,
          maxRows: limits.importRows,
        });
      } catch (error) {
        if (error instanceof CsvError)
          throw new AppError(
            error.code,
            error.line === undefined
              ? "The CSV file is invalid."
              : `The CSV file is invalid (line ${error.line}).`,
          );
        throw error;
      }
      const metadata = importMetadata(await deps.records(ctx).getModule(module), module);
      const locale = await localeOf(ctx);
      const fields = metadata.fields.filter(importable).map((field) => {
        const label = locale.fieldLabel(module, field);
        const aliases = [field.label, ...locale.fieldAliases(module, field)].filter(
          (name, index, all) =>
            name !== label && name !== field.apiName && all.indexOf(name) === index,
        );
        return {
          apiName: field.apiName,
          label,
          required: field.required,
          type: field.dataType,
          ...(aliases.length ? { aliases } : {}),
        };
      });
      const uploadId = crypto.randomUUID();
      const uploads = state(ctx).uploads;
      while (uploads.size >= 5) {
        const oldest = uploads.keys().next().value;
        if (oldest) uploads.delete(oldest);
      }
      uploads.set(uploadId, {
        id: uploadId,
        userId: ctx.userId,
        module,
        fileName: file.name,
        charset: file.charset,
        ...parsed,
        at: clock().getTime(),
      });
      const assignmentRules = await deps.assignmentRules?.(ctx, module);
      return copy({
        ...(assignmentRules?.length ? { assignmentRules } : {}),
        uploadId,
        fileName: file.name,
        charset: file.charset,
        delimiter: parsed.delimiter,
        headers: parsed.headers,
        sampleRows: parsed.rows.slice(0, 5),
        rowCount: parsed.rows.length,
        suggestedMapping: suggestMapping(parsed.headers, fields, [
          englishLocale.recordIdLabel,
          locale.recordIdLabel,
        ]).map((item) =>
          isTimestampColumn(parsed.rows, item.column) &&
          fields.find((field) => field.apiName === item.field)?.type === "picklist"
            ? { column: item.column, field: null }
            : item,
        ),
        fields,
        matchFields: matchFields(metadata, module, locale),
      });
    },
    async runImport(ctx, module, uploadId, settings) {
      requireImportModule(module);
      const createdBy = await actor(ctx);
      await authorizeImport(ctx, module, settings.mode);
      const uploads = state(ctx).uploads;
      const upload = uploads.get(uploadId);
      if (!upload || upload.userId !== ctx.userId || upload.module !== module)
        throw new AppError("upload_expired", errorText("uploadAgain", "Upload again to continue."));
      const records = deps.records(ctx);
      const metadata = importMetadata(await records.getModule(module), module);
      const matchField = validateMapping(metadata, module, upload, settings);
      // Claim once after asynchronous preflight, preventing concurrent reuse.
      if (state(ctx).uploads.get(uploadId) !== upload)
        throw new AppError("upload_expired", errorText("uploadAgain", "Upload again to continue."));
      uploads.delete(uploadId);
      const job: ImportJob = {
        id: crypto.randomUUID(),
        module,
        fileName: upload.fileName,
        createdBy,
        createdAt: clock().toISOString(),
        status: "failed",
        counts: { created: 0, updated: 0, skipped: 0, errors: 0 },
        undoable: false,
        rows: [],
      };
      const clean = copy(job);
      const locale = await localeOf(ctx);
      // Starts from nothing each time: it runs again when another process wrote meanwhile.
      const run = () =>
        importRows(
          ctx,
          deps.records(ctx),
          deps,
          upload,
          copy(settings),
          metadata,
          matchField,
          Object.assign(job, copy(clean)),
          locale,
        );
      // Refused rows are reported; a failure that stops the run keeps none of its rows.
      const createdIds = await (records.atomically ? records.atomically(run) : run());
      state(ctx).imports.set(job.id, { job, createdIds });
      return copy(job);
    },
    async listImports(ctx) {
      await actor(ctx);
      const mine = await scopeOf(ctx);
      return newest(
        [...state(ctx).imports.values()].filter((entry) => mine(entry.job)).map((e) => e.job),
      );
    },
    async getImport(ctx, id) {
      await actor(ctx);
      const entry = stored(state(ctx).imports, id);
      if (!(await scopeOf(ctx))(entry.job)) throw new NotFoundError();
      return copy(entry.job);
    },
    async undoImport(ctx, id) {
      await actor(ctx);
      const entry = stored(state(ctx).imports, id);
      if (!(await scopeOf(ctx))(entry.job)) throw new NotFoundError();
      if (!entry.job.undoable)
        throw new AppError(
          "not_undoable",
          errorText("importNotUndoable", "This import cannot be undone."),
        );
      await deps.authorize(ctx, entry.job.module, "delete");
      if (!entry.job.undoable)
        throw new AppError(
          "not_undoable",
          errorText("importNotUndoable", "This import cannot be undone."),
        );
      entry.job.undoable = false;
      const records = deps.records(ctx);
      const createdIds = entry.createdIds;
      const undo = async () => {
        entry.createdIds = createdIds;
        const turn = turnTaker();
        for (const recordId of [...entry.createdIds]) {
          const wait = turn();
          if (wait) await wait;
          await deps.authorize(ctx, entry.job.module, "delete");
          try {
            await records.get(entry.job.module, recordId);
            await records.delete(entry.job.module, [recordId]);
          } catch (error) {
            if (!isAppError(error) || error.code !== "not_found") throw error;
          }
          entry.createdIds = entry.createdIds.filter((candidate) => candidate !== recordId);
        }
      };
      try {
        await (records.atomically ? records.atomically(undo) : undo());
        entry.job.status = "undone";
      } catch (error) {
        // A retry skips the records that are already gone.
        entry.createdIds = createdIds;
        entry.job.undoable = createdIds.length > 0;
        throw error;
      }
      return copy(entry.job);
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
      const scope = request.ids
        ? "Selected records"
        : (request.viewId
            ? await records.getView(request.module, request.viewId)
            : await allView(records, request.module)
          ).name;
      const job = {
        id: crypto.randomUUID(),
        module: request.module,
        scope,
        createdBy,
        createdAt: now.toISOString(),
        status: "completed" as "completed" | "failed",
        rowCount: 0,
        fileName: `${locale.moduleLabel?.(request.module) ?? request.module}_${zonedDay(now, timeZone)}.csv`,
      };
      const entry: import("./history").StoredExport = {
        job,
        fields: fields.map((field) => field.apiName),
      };
      try {
        const result = await exportRecords(records, request, fields, limits, {
          locale,
          timeZone,
          ...(numberFormat ? { numberFormat } : {}),
          actors: await deps.listActors(ctx),
        });
        await deps.authorize(ctx, request.module, "export");
        entry.file = result.file;
        job.scope = result.scope;
        job.rowCount = result.rowCount;
      } catch (error) {
        if (!isAppError(error) || error.code !== "export_too_large") throw error;
        entry.job = { ...job, status: "failed", code: "export_too_large" };
      }
      const { exports } = state(ctx);
      exports.set(job.id, entry);
      trimExportFiles(exports);
      return copy(entry.job);
    },
    async listExports(ctx) {
      await actor(ctx);
      const mine = await scopeOf(ctx);
      return newest(
        [...state(ctx).exports.values()].filter((entry) => mine(entry.job)).map((e) => e.job),
      );
    },
    async downloadExport(ctx, id) {
      await actor(ctx);
      const entry = stored(state(ctx).exports, id);
      if (!(await scopeOf(ctx))(entry.job)) throw new NotFoundError();
      await deps.authorize(ctx, entry.job.module, "export");
      const metadata = await deps.records(ctx, "export").getModule(entry.job.module);
      exportFields(metadata.fields, {
        module: entry.job.module,
        fields: { include: entry.fields },
      });
      if (!entry.file) throw new NotFoundError();
      return { fileName: entry.job.fileName, body: entry.file.stream() };
    },
    async sampleCsv(ctx, module) {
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
        fileName: `${module}_Sample.csv`,
        body: serializeCsv(
          fields.map((field) => locale.fieldLabel(module, field)),
          [fields.map(sampleValue)],
        ),
      };
    },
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
