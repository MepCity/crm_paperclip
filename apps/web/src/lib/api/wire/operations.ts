import type { CustomizationService } from "@crm/core/customization";
import { errorText, NotFoundError, ValidationError } from "@crm/core/errors";
import type {
  ConvertibleModule,
  ConvertLeadInput,
  ConvertLeadResult,
  ConvertTarget,
  ListQuery,
  ModuleMetadataReader,
  ModuleViewsChange,
  RecordData,
  RecordInput,
  RecordService,
  RecordViewReader,
  RecordWriteOptions,
  SearchQuery,
  SortSpec,
  TaxDefinition,
  ViewUserState,
  ViewUserStateChange,
} from "@crm/core/records";
import { checkedBookingPreferences, SERVICES } from "@crm/core/records/booking";
import { guidedAnswersSchema } from "@crm/core/records/cpq";
import {
  createProjectFromTemplate,
  saveProjectAsTemplate,
} from "@crm/core/records/project-templates";
import { PROJECTS } from "@crm/core/records/projects";
import { retireService } from "@crm/core/records/retire-service";
import { SUMMARY_AGGREGATES, SUMMARY_INTERVALS } from "@crm/core/records/summary-groups";
import type { ChosenOwner } from "@crm/core/records/thresholds";
import { PRODUCT_LINE_FIELDS, withAmountDiscount } from "@crm/core/records/write-conflict";
import { onlyKeys } from "../only-keys";
import {
  decodeActivityFilter,
  decodeCampaignFilter,
  decodeCriteria,
  decodeInput,
  decodeRelatedModules,
  decodeSystemFilters,
  encodeActivitySummaries,
  encodeCurrency,
  encodeField,
  encodeInfo,
  encodeLayout,
  encodeModule,
  encodeRecord,
  encodeRecordWriteResult,
  encodeView,
  encodeViewSummary,
  encodeWriteResult,
  invalid,
  object,
  referenceKeys,
} from "./codec";
import { customViewOperations, withUserStates } from "./custom-views";
import { customizationOperations } from "./customization";
import type { ErrorLocalizer } from "./errors";
import { kanbanViewOperations } from "./kanban-views";
import { MAX_SEARCH_LENGTH } from "./limits";
import { bodyOf } from "./request-body";
import { checkedFields, each, existing, rowsOf } from "./several";
import type { WireMember } from "./types";

export type OperationDeps = {
  records: RecordService & ModuleMetadataReader & RecordViewReader;
  members: () => Promise<readonly WireMember[]>;
  /** People who left; their names still label the records they own or wrote. */
  formerMembers?: () => Promise<readonly WireMember[]>;
  /** User ids the actor may pick as owner (`onlyListSubordinates`); undefined/null = everyone. */
  pickableUserIds?: () => Promise<ReadonlySet<string> | null>;
  customization?: () => CustomizationService;
  /** What the actor chose for the views of a module; without it views carry no personal facts. */
  viewStates?: {
    list(module: string): Promise<readonly ViewUserState[]>;
    change(module: string, viewId: string, change: ViewUserStateChange): Promise<void>;
    changeModule(module: string, change: ModuleViewsChange): Promise<void>;
    lockReady(module: string, view: { id: string; name: string }, locked: boolean): Promise<void>;
    /** Whether a lock of a ready-made view is the reader's to set and does not bind them. */
    mayLockReady(): Promise<boolean>;
  };
  /** Whom a view can be shared with. */
  shareSubjects?: () => Promise<{
    users: readonly { id: string; name: string }[];
    roles: readonly { id: string; name: string }[];
  }>;
  /** The owner an assignment rule (`lar_id`) gives a new record; null when it chooses nobody. */
  assignOwner?: (
    module: string,
    ruleId: string,
    fields: RecordInput,
  ) => Promise<{ userId: string; chosen?: ChosenOwner; release(): Promise<void> } | null>;
  /** The language of the errors that stand inside a result. */
  localizer?: () => Promise<ErrorLocalizer>;
  /** Runs after a committed lead conversion (ad attribution copy, ADR 0019 §7). */
  afterLeadConvert?: (leadId: string, result: ConvertLeadResult) => Promise<void>;
};
export type OperationRequest = {
  params?: Record<string, string>;
  query: Record<string, string>;
  request?: { text(): Promise<string>; headers?: Pick<Headers, "get"> };
  body?: unknown;
};
export type OperationResult =
  | { status: 200; body: unknown }
  | { status: 204; body: null }
  /** Several records of which some or all were refused; the body has a result for each. */
  | { status: number; body: { data: readonly unknown[] } };
export type Operation = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  /**
   * A large answer that rarely changes: the browser keeps it and asks each time whether it is
   * still the same. It is worked out for the reader every time, so nobody sees old rights.
   */
  revalidates?: true;
  run(deps: OperationDeps, request: OperationRequest): Promise<OperationResult>;
};
const ok = (body: unknown): OperationResult => ({ status: 200, body });
const empty = (): OperationResult => ({ status: 204, body: null });
const moduleOf = (input: OperationRequest) =>
  input.params?.module ??
  input.query.module ??
  invalid("module", errorText("chooseModule", "Choose a module."));
const viewIdOf = (input: OperationRequest) =>
  input.query.cvid || invalid("viewId", "Choose a view.");
const recordIdOf = (input: OperationRequest) => input.params?.recordId || invalid("id");
function positive(value: string | undefined, fallback: number, key: string): number {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1)
    invalid(key);
  return Number(value);
}
function paging(input: OperationRequest, fallback: number) {
  return {
    page: positive(input.query.page, 1, "page"),
    perPage: positive(input.query.per_page, fallback, "perPage"),
  };
}
/** Forward the schema token without inventing a current revision for an old client. */
function writeOptions(body: Record<string, unknown>): [] | [RecordWriteOptions] {
  const token = body.expectedRevision;
  if (token === undefined) return [];
  const valid = (value: unknown): value is string =>
    typeof value === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(value);
  if (valid(token)) return [{ expectedRevision: token }];
  const revisions = object(token, "expectedRevision");
  if (!Object.keys(revisions).length || Object.values(revisions).some((value) => !valid(value)))
    invalid("expectedRevision");
  return [{ expectedRevision: revisions as Record<string, string> }];
}
function createOptions(body: Record<string, unknown>): [] | [RecordWriteOptions] {
  const [options] = writeOptions(body);
  const source = body.clone_from;
  if (source === undefined) return options ? [options] : [];
  if (typeof source !== "string" || !/^[0-9]{1,32}$/.test(source)) invalid("clone_from");
  return [{ ...options, cloneFrom: source }];
}
/** An owner that an assignment rule chose keeps to the assignment thresholds. */
const withAssignment = (
  [options]: [] | [RecordWriteOptions],
  chosen: ChosenOwner | undefined,
): [] | [RecordWriteOptions] =>
  chosen ? [{ ...options, assignment: { ...chosen, channel: "api" } }] : options ? [options] : [];
function sourcesOf(value: unknown): Record<string, string> {
  const sources = object(value, "sources");
  if (Object.values(sources).some((id) => typeof id !== "string")) invalid("sources");
  return sources as Record<string, string>;
}
const WRITE_KEYS = ["expectedRevision"];
/** The JSON object of a write; what the call would not read is refused. */
const bodyWith = async (input: OperationRequest, key: string, keys: readonly string[]) =>
  onlyKeys(object(await bodyOf(input), key), [...keys, ...WRITE_KEYS]);
/** How the body of a request writes one of its records: alone and among several the same way. */
async function writerOf(
  { records, members, assignOwner }: OperationDeps,
  input: OperationRequest,
  body: Record<string, unknown>,
  conditionalUpdate = false,
) {
  const module = moduleOf(input);
  const update =
    conditionalUpdate &&
    (input.request?.headers?.get("If-Unmodified-Since") != null || body.seen !== undefined)
      ? await import("./update-options")
      : undefined;
  const condition = update?.unmodifiedSince(input.request?.headers);
  const metadata = await records.getModule(module);
  const rule = body.lar_id;
  if (rule !== undefined && typeof rule !== "string") invalid("lar_id");
  const recordMembers = await members();
  const written = (record: RecordData, message: string) =>
    encodeRecordWriteResult(record, metadata, recordMembers, message);
  return {
    metadata,
    async add(row: unknown) {
      const fields = decodeInput(row, metadata);
      const assigned = rule ? await assignOwner?.(module, rule, fields) : null;
      const record = await records
        .create(
          module,
          assigned ? { ...fields, Owner: assigned.userId } : fields,
          ...withAssignment(createOptions(body), assigned?.chosen),
        )
        .catch(async (error: unknown) => {
          await assigned?.release();
          throw error;
        });
      return written(record, "record added");
    },
    async change(id: string, row: unknown, omitId = false) {
      const fields = decodeInput(row, metadata, omitId);
      const [options] = writeOptions(body);
      const seen =
        body.seen === undefined ? undefined : update?.decodeSeen(body.seen, fields, metadata);
      const patchRows =
        !seen &&
        metadata.fields.some(
          (field) =>
            Object.hasOwn(fields, field.apiName) &&
            (field.subform || PRODUCT_LINE_FIELDS.has(field.apiName)),
        );
      const flags =
        options || condition || seen || patchRows
          ? ([
              {
                ...options,
                ...(condition ? { unmodifiedSince: condition } : {}),
                ...(seen ? { seen } : {}),
                ...(patchRows ? { patchRows: true } : {}),
              },
            ] as const)
          : ([] as const);
      const changes =
        !seen && metadata.fields.some(({ apiName }) => PRODUCT_LINE_FIELDS.has(apiName))
          ? withAmountDiscount(fields)
          : fields;
      return written(await records.update(module, id, changes, ...flags), "record updated");
    },
  };
}
const isConvertible = (module: string): module is ConvertibleModule =>
  module === "Quotes" || module === "Sales_Orders";
async function restrictions(
  input: OperationRequest,
): Promise<
  Pick<
    ListQuery,
    | "filters"
    | "search"
    | "activityFilter"
    | "campaignFilter"
    | "systemFilters"
    | "relatedModules"
    | "includeActivitySummary"
  >
> {
  const value = await bodyOf(input);
  if (value === undefined) return {};
  const body = onlyKeys(object(value, "filters"), [
    ...["filters", "search", "activity_filter", "campaign_filter", "system_filters"],
    ...["related_modules", "include_activity_summary"],
  ]);
  if (body.search !== undefined && typeof body.search !== "string") invalid("search");
  if (typeof body.search === "string" && body.search.length > MAX_SEARCH_LENGTH)
    invalid("search", "Send at most 2000 characters.");
  if (
    body.include_activity_summary !== undefined &&
    typeof body.include_activity_summary !== "boolean"
  )
    invalid("includeActivitySummary");
  return {
    ...(body.system_filters === undefined
      ? {}
      : { systemFilters: decodeSystemFilters(body.system_filters) }),
    ...(body.related_modules === undefined
      ? {}
      : { relatedModules: decodeRelatedModules(body.related_modules) }),
    ...(body.campaign_filter === undefined
      ? {}
      : { campaignFilter: decodeCampaignFilter(body.campaign_filter) }),
    ...(body.activity_filter === undefined
      ? {}
      : { activityFilter: decodeActivityFilter(body.activity_filter) }),
    ...(body.include_activity_summary === undefined
      ? {}
      : { includeActivitySummary: body.include_activity_summary as boolean }),
    ...(body.filters === undefined ? {} : { filters: decodeCriteria(body.filters) }),
    ...(body.search === undefined ? {} : { search: body.search as string }),
  };
}
/** Lists one request may ask for. */
export const MAX_LISTS = 50;
/** Asks once, however many wait for the answer. */
function once<T>(ask: () => Promise<T>): () => Promise<T> {
  let answer: Promise<T> | undefined;
  return () => {
    answer ??= ask();
    return answer;
  };
}
export function sortOf(input: Pick<OperationRequest, "query">): SortSpec | undefined {
  const { sort_by: field, sort_order: order } = input.query;
  if (field === undefined && order === undefined) return undefined;
  if (!field || (order !== "asc" && order !== "desc")) invalid("sort");
  return { field, order };
}
/** One page of a list, as `bulk` and each of `lists` answer it. */
async function bulkAnswer(
  { records, members, formerMembers }: OperationDeps,
  input: OperationRequest,
): Promise<OperationResult> {
  const module = moduleOf(input);
  const view = await records.getView(module, viewIdOf(input));
  const metadata = await records.getModule(module);
  const sort = sortOf(input);
  const requested = input.query.fields === undefined ? [] : input.query.fields.split(",");
  const query: ListQuery = {
    viewId: view.id,
    ...paging(input, 30),
    ...(await restrictions(input)),
    fields: [...new Set([...view.columns, ...requested])],
    ...(sort ? { sort } : {}),
  };
  const result = await records.list(module, query);
  if (!result.records.length && result.activitySummaries === undefined) return empty();
  const recordMembers = [...(await members()), ...((await formerMembers?.()) ?? [])];
  return ok({
    data: result.records.map((row) => encodeRecord(row, metadata, recordMembers)),
    info: encodeInfo(result, result.records.length),
    ...(result.activitySummaries === undefined
      ? {}
      : { activity_summaries: encodeActivitySummaries(result.activitySummaries) }),
    ...(result.shared ? { shared_records: result.shared } : {}),
  });
}
function collection<T>(
  rows: readonly T[],
  key: string,
  input: OperationRequest,
  fallback: number,
  extra: Record<string, unknown> = {},
): OperationResult {
  const { page, perPage } = paging(input, fallback);
  const start = (page - 1) * perPage;
  const items = rows.slice(start, start + perPage);
  if (!items.length) return empty();
  // Inventory endpoints have no applied record sort in the observed info tree.
  return ok({
    [key]: items,
    info: {
      per_page: perPage,
      count: items.length,
      page,
      more_records: start + perPage < rows.length,
      ...extra,
    },
  });
}

function idsOf(body: Record<string, unknown>): string[] {
  if (!Array.isArray(body.ids) || body.ids.some((id) => typeof id !== "string" || !id))
    invalid("ids");
  return [...body.ids] as string[];
}

async function convertTarget(
  records: RecordService,
  module: string,
  value: unknown,
  key: string,
): Promise<ConvertTarget | undefined> {
  if (value === undefined || value === null) return undefined;
  const target = onlyKeys(object(value, key), ["reuseId", "update", "create"]);
  const metadata = await records.getModule(module);
  if (typeof target.reuseId === "string" && target.reuseId)
    return {
      reuseId: target.reuseId,
      ...(target.update === undefined ? {} : { update: decodeInput(target.update, metadata) }),
    };
  if (target.create !== undefined) return { create: decodeInput(target.create, metadata) };
  return invalid(key);
}

function stringList(value: unknown, key: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item))
    invalid(key);
  return [...value] as string[];
}
function searchQuery(body: Record<string, unknown>): SearchQuery {
  onlyKeys(body, ["text", "scope", "modules", "fields", "filters", "page", "perPage", "sort"]);
  if (typeof body.text !== "string") invalid("text");
  if (body.scope !== undefined && body.scope !== "all" && body.scope !== "nameOrTags")
    invalid("scope");
  for (const key of ["page", "perPage"]) {
    if (
      body[key] !== undefined &&
      (typeof body[key] !== "number" || !Number.isSafeInteger(body[key]) || Number(body[key]) < 1)
    )
      invalid(key);
  }
  let sort: SortSpec | undefined;
  if (body.sort !== undefined) {
    const value = object(body.sort, "sort");
    if (typeof value.field !== "string" || (value.order !== "asc" && value.order !== "desc"))
      invalid("sort");
    sort = { field: value.field, order: value.order };
  }
  return {
    text: body.text,
    ...(body.scope === undefined ? {} : { scope: body.scope as SearchQuery["scope"] }),
    ...(body.modules === undefined ? {} : { modules: stringList(body.modules, "modules") }),
    ...(body.fields === undefined ? {} : { fields: stringList(body.fields, "fields") }),
    ...(body.filters === undefined ? {} : { filters: decodeCriteria(body.filters) }),
    ...(body.page === undefined ? {} : { page: body.page as number }),
    ...(body.perPage === undefined ? {} : { perPage: body.perPage as number }),
    ...(sort ? { sort } : {}),
  };
}

/** The sole API path inventory, shared with the browser HTTP adapter. */
export const operations = {
  // Module 2 discovery uses local domain response DTOs, not reference request shapes.
  search: {
    method: "POST",
    path: "/crm/v2.2/actions/search",
    async run({ records }, input) {
      return ok(await records.search(searchQuery(object(await bodyOf(input), "query"))));
    },
  },
  duplicateGroups: {
    method: "POST",
    path: "/crm/v2.2/{module}/actions/duplicate_groups",
    async run({ records }, input) {
      const body = await bodyWith(input, "fields", ["fields"]);
      return ok(
        await records.findDuplicateGroups(moduleOf(input), stringList(body.fields, "fields")),
      );
    },
  },
  merge: {
    method: "POST",
    path: "/crm/v2.2/{module}/actions/merge",
    async run({ records }, input) {
      const module = moduleOf(input);
      const body = await bodyWith(input, "merge", [
        "masterId",
        "duplicateIds",
        "values",
        "sources",
      ]);
      if (typeof body.masterId !== "string" || !body.masterId) invalid("masterId");
      const metadata = await records.getModule(module);
      return ok(
        await records.merge(
          module,
          {
            masterId: body.masterId,
            duplicateIds: stringList(body.duplicateIds, "duplicateIds"),
            values: decodeInput(body.values, metadata),
            ...(body.sources === undefined ? {} : { sources: sourcesOf(body.sources) }),
          },
          ...writeOptions(body),
        ),
      );
    },
  },
  convertLead: {
    method: "POST",
    path: "/crm/v2.2/{module}/{recordId}/actions/convert",
    async run({ records, afterLeadConvert }, input) {
      const module = moduleOf(input);
      await records.getModule(module);
      if (isConvertible(module)) {
        const target = input.query.target ?? "Invoices";
        if (!records.convertDocument)
          invalid(
            "module",
            errorText("documentConversionUnsupported", "Document conversion is not supported."),
          );
        if (target !== "Invoices" && target !== "Sales_Orders") invalid("target");
        return ok({ id: await records.convertDocument(module, recordIdOf(input), target) });
      }
      if (module !== "Leads")
        invalid("module", errorText("leadConversionModule", "Only leads can be converted."));
      const body = await bodyWith(input, "convert", ["account", "contact", "deal", "contactRole"]);
      const [account, contact, deal] = await Promise.all([
        convertTarget(records, "Accounts", body.account, "account"),
        convertTarget(records, "Contacts", body.contact, "contact"),
        convertTarget(records, "Deals", body.deal, "deal"),
      ]);
      const request: ConvertLeadInput = {
        ...(account ? { account } : {}),
        ...(contact ? { contact } : {}),
        ...(deal ? { deal } : {}),
        ...(typeof body.contactRole === "string" ? { contactRole: body.contactRole } : {}),
      };
      const leadId = recordIdOf(input);
      const result = await records.convertLead(leadId, request, ...writeOptions(body));
      await afterLeadConvert?.(leadId, result);
      return ok(result);
    },
  },
  conversionTargets: {
    method: "GET",
    path: "/crm/v2.2/{module}/{recordId}/actions/convert",
    async run({ records }, input) {
      const module = moduleOf(input);
      if (!isConvertible(module))
        throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
      return ok({
        targets: (await records.conversionTargets?.(module, recordIdOf(input))) ?? [],
      });
    },
  },
  priceBooks: {
    method: "GET",
    path: "/crm/v2.2/{module}/{recordId}/price_books",
    async run({ records }, input) {
      if (moduleOf(input) !== "Products" || !records.priceBooksOf)
        throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
      return ok(await records.priceBooksOf(recordIdOf(input)));
    },
  },
  previewLines: {
    method: "POST",
    path: "/crm/v2.2/{module}/actions/preview_lines",
    async run({ records }, input) {
      const module = moduleOf(input);
      if (!records.previewLines)
        throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
      const body = object(await bodyOf(input), "data");
      const named = (key: "id" | "clone_from") => {
        const value = body[key];
        if (value !== undefined && typeof value !== "string") invalid(key);
        return value as string | undefined;
      };
      return ok(
        await records.previewLines(module, {
          id: named("id"),
          cloneFrom: named("clone_from"),
          input: decodeInput(body.data, await records.getModule(module)),
        }),
      );
    },
  },
  guidedFlows: {
    method: "GET",
    path: "/crm/v2.2/{module}/actions/guided_flows",
    async run({ records }, input) {
      return ok({ guided_flows: (await records.guidedFlows?.(moduleOf(input))) ?? [] });
    },
  },
  guidedProducts: {
    method: "POST",
    path: "/crm/v2.2/{module}/actions/guided_products",
    async run({ records }, input) {
      const module = moduleOf(input);
      // A module that is not there comes before what is wrong with the question.
      await records.getModule(module);
      const body = object(await bodyOf(input), "data");
      const answers = guidedAnswersSchema.safeParse(body.answers);
      if (typeof body.flow !== "string") return invalid("flow");
      if (!answers.success) return invalid("answers");
      if (!records.guidedProducts)
        throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
      return ok(await records.guidedProducts(module, body.flow, answers.data));
    },
  },
  bookingSettings: {
    method: "GET",
    path: "/crm/v2.2/settings/booking",
    async run({ records }) {
      return ok({ booking: await records.bookingSettings?.() });
    },
  },
  saveBookingSettings: {
    method: "PUT",
    path: "/crm/v2.2/settings/booking",
    async run({ records }, input) {
      const { preferences } = await bodyWith(input, "preferences", ["preferences"]);
      if (!records.saveBookingPreferences) invalid("preferences");
      return ok({
        preferences: await records.saveBookingPreferences(checkedBookingPreferences(preferences)),
      });
    },
  },
  bookingTimes: {
    method: "GET",
    path: "/crm/v2.2/{module}/{recordId}/booking_times",
    async run({ records }, input) {
      if (moduleOf(input) !== SERVICES || !records.bookingTimes)
        throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
      return ok({
        times: await records.bookingTimes(recordIdOf(input), {
          from: input.query.from ?? "",
          to: input.query.to ?? "",
          exceptId: input.query.except,
        }),
      });
    },
  },
  pendingAppointments: {
    method: "GET",
    path: "/crm/v2.2/{module}/{recordId}/pending_appointments",
    async run({ records }, input) {
      if (moduleOf(input) !== SERVICES || !records.pendingAppointments)
        throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
      return ok({
        ids: await records.pendingAppointments(recordIdOf(input), input.query.from ?? ""),
      });
    },
  },
  projectFromTemplate: {
    method: "POST",
    path: "/crm/v2.2/{module}/actions/from_template",
    async run({ records }, input) {
      if (moduleOf(input) !== PROJECTS)
        throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
      const metadata = await records.getModule(PROJECTS);
      const { data, template_id } = await bodyWith(input, "data", ["data", "template_id"]);
      if (!Array.isArray(data) || data.length !== 1)
        invalid("data", errorText("sendOneRecord", "Send exactly one record."));
      if (typeof template_id !== "string") return invalid("template_id");
      const fields = decodeInput((data as unknown[])[0], metadata);
      const { id } = await createProjectFromTemplate(records, template_id, fields);
      return ok({ id });
    },
  },
  saveProjectAsTemplate: {
    method: "POST",
    path: "/crm/v2.2/{module}/{recordId}/actions/save_as_template",
    async run({ records }, input) {
      if (moduleOf(input) !== PROJECTS)
        throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
      const { name, description } = await bodyWith(input, "name", ["name", "description"]);
      const { id } = await saveProjectAsTemplate(records, recordIdOf(input), {
        name: typeof name === "string" ? name : "",
        description: typeof description === "string" ? description : null,
      });
      return ok({ id });
    },
  },
  retireService: {
    method: "POST",
    path: "/crm/v2.2/{module}/{recordId}/actions/retire",
    async run({ records }, input) {
      if (moduleOf(input) !== SERVICES)
        throw new NotFoundError(errorText("moduleNotFound", "Module not found."));
      const { from, pending, reason, note } = await bodyWith(input, "from", [
        ...["from", "pending", "reason", "note"],
      ]);
      const text = (value: unknown) => (typeof value === "string" ? value : undefined);
      if (pending !== "keep" && pending !== "cancel") invalid("pending");
      const { cancelled } = await retireService(records, recordIdOf(input), {
        from: text(from) ?? "",
        pending,
        reason: text(reason),
        note: text(note),
      });
      return ok({ cancelled });
    },
  },
  taxes: {
    method: "GET",
    path: "/crm/v2.2/org/taxes",
    async run({ records }) {
      return ok({ taxes: (await records.listTaxes?.()) ?? [] });
    },
  },
  saveTaxes: {
    method: "PUT",
    path: "/crm/v2.2/org/taxes",
    async run({ records }, input) {
      const { taxes } = await bodyWith(input, "taxes", ["taxes"]);
      if (!Array.isArray(taxes) || !records.saveTaxes) invalid("taxes");
      return ok({ taxes: await records.saveTaxes(taxes as TaxDefinition[]) });
    },
  },
  deduplicate: {
    method: "POST",
    path: "/crm/v2.2/{module}/actions/deduplicate",
    async run({ records }, input) {
      const body = await bodyWith(input, "fields", ["fields"]);
      return ok(
        await records.deduplicate(
          moduleOf(input),
          stringList(body.fields, "fields"),
          ...writeOptions(body),
        ),
      );
    },
  },
  currencies: {
    method: "GET",
    path: "/crm/v2.2/org/currencies",
    async run({ records }) {
      return ok({ currencies: [encodeCurrency(await records.getHomeCurrency())] });
    },
  },
  module: {
    method: "GET",
    path: "/crm/v2.2/settings/modules/{module}",
    async run({ records, customization }, input) {
      const metadata = await records.getModuleProjection(moduleOf(input));
      return ok({
        modules: [encodeModule(metadata)],
        revision: metadata.revision,
        ...(customization
          ? { capabilities: (await customization().prepare()).capabilities(moduleOf(input)) }
          : {}),
      });
    },
  },
  fields: {
    method: "GET",
    path: "/crm/v2.2/settings/fields",
    revalidates: true,
    async run({ records }, input) {
      const metadata = await records.getModuleProjection(moduleOf(input));
      return metadata.fields.length
        ? ok({ fields: metadata.fields.map(encodeField), revision: metadata.revision })
        : empty();
    },
  },
  layouts: {
    method: "GET",
    path: "/crm/v2.1/settings/layouts",
    revalidates: true,
    async run({ records }, input) {
      const metadata = await records.getModuleProjection(moduleOf(input));
      if (!metadata.layout.length) return empty();
      // The screen reads the field dictionary separately and only needs section placement.
      const layout =
        input.query.layout_fields === "names"
          ? encodeLayout(metadata, ({ apiName }) => ({ api_name: apiName }))
          : encodeLayout(metadata);
      return ok({ layouts: [layout], revision: metadata.revision });
    },
  },
  views: {
    method: "GET",
    path: "/crm/v9/settings/custom_views",
    async run({ records, viewStates }, input) {
      const metadata = await records.getModuleProjection(moduleOf(input));
      const views = await withUserStates(metadata.views, moduleOf(input), viewStates);
      const defaultView = views.find((view) => view.isDefault);
      return collection(views.map(encodeViewSummary), "custom_views", input, 200, {
        ...(defaultView ? { default: defaultView.id } : {}),
        revision: metadata.revision,
      });
    },
  },
  view: {
    method: "GET",
    path: "/crm/v9/settings/custom_views/{viewId}",
    async run({ records, viewStates }, input) {
      const metadata = await records.getModuleProjection(moduleOf(input));
      const id = input.params?.viewId || invalid("viewId");
      const view = metadata.views.find((candidate) => candidate.id === id);
      if (!view) throw new NotFoundError(errorText("viewNotFound", "View not found."));
      const [shown] = await withUserStates([view], moduleOf(input), viewStates);
      return ok({ custom_views: [encodeView(shown ?? view)], revision: metadata.revision });
    },
  },
  bulk: {
    method: "POST",
    path: "/crm/v2.2/{module}/bulk",
    run: bulkAnswer,
  },
  /** Several lists that differ in their filters only, such as the columns of a board. */
  lists: {
    method: "POST",
    path: "/crm/v2.2/{module}/actions/lists",
    async run(deps, input) {
      const { lists, ...rest } = object((await bodyOf(input)) ?? {}, "lists");
      if (!Array.isArray(lists) || !lists.length || lists.length > MAX_LISTS)
        invalid("lists", `Ask for 1 to ${MAX_LISTS} lists.`);
      // Each is answered as `bulk` answers it alone: the same rights, order and paging.
      const members = once(deps.members);
      const formerMembers = deps.formerMembers && once(deps.formerMembers);
      const answers = await Promise.all(
        lists.map((filters) =>
          bulkAnswer(
            { ...deps, members, ...(formerMembers ? { formerMembers } : {}) },
            { ...input, body: { ...rest, ...(filters === null ? {} : { filters }) } },
          ),
        ),
      );
      return ok({ lists: answers.map(({ body }) => body) });
    },
  },
  summarize: {
    method: "POST",
    path: "/crm/v2.2/{module}/actions/grouped_counts",
    async run({ records }, input) {
      const groupBy = input.query.group_by || invalid("groupBy");
      const interval = SUMMARY_INTERVALS.find((name) => name === input.query.interval);
      if (input.query.interval !== undefined && !interval) invalid("interval");
      const aggregate = SUMMARY_AGGREGATES.find((name) => name === input.query.aggregate);
      if (input.query.aggregate !== undefined && !aggregate) invalid("aggregate");
      return ok({
        groups: await records.summarize(moduleOf(input), {
          viewId: viewIdOf(input),
          groupBy,
          ...(input.query.sum === undefined ? {} : { sum: input.query.sum }),
          ...(interval ? { interval } : {}),
          ...(aggregate ? { aggregate } : {}),
          ...(await restrictions(input)),
        }),
      });
    },
  },
  count: {
    method: "POST",
    path: "/crm/v2.2/{module}/actions/count",
    async run({ records }, input) {
      return ok({
        count: await records.count(moduleOf(input), {
          viewId: viewIdOf(input),
          ...(await restrictions(input)),
        }),
      });
    },
  },
  record: {
    method: "GET",
    path: "/crm/v2.2/{module}/{recordId}",
    async run({ records, members, formerMembers }, input) {
      const module = moduleOf(input);
      const metadata = await records.getModule(module);
      // Read first: a missing or refused record must not load the member directory.
      const record = await records.get(module, recordIdOf(input));
      const known = [...(await members()), ...((await formerMembers?.()) ?? [])];
      return ok({
        data: [encodeRecord(record, metadata, known)],
      });
    },
  },
  users: {
    method: "GET",
    path: "/crm/v9/users",
    async run({ members, formerMembers, pickableUserIds }, input) {
      const pickable = (await pickableUserIds?.()) ?? null;
      const current = (await members()).map((member) => ({
        member,
        active: !pickable || pickable.has(member.userId),
      }));
      // `AllUsers` is for showing names: it adds the people who cannot be picked any more.
      const listed =
        input.query.type === "AllUsers"
          ? [
              ...current,
              ...((await formerMembers?.()) ?? []).map((member) => ({ member, active: false })),
            ]
          : current.filter((row) => row.active);
      return collection(
        listed.map(({ member, active }) => ({
          id: member.userId,
          full_name: member.name,
          email: member.email,
          ...(active ? {} : { status: "inactive" as const }),
        })),
        "users",
        input,
        200,
      );
    },
  },
  create: {
    method: "POST",
    path: "/crm/v2.2/{module}",
    async run(deps, input) {
      const body = await bodyWith(input, "data", ["data", "lar_id", "clone_from"]);
      const rows = rowsOf(body.data);
      if (rows.length > 1 && body.clone_from !== undefined) invalid("clone_from");
      const { add } = await writerOf(deps, input, body);
      // The answer to one record is the one the application's own pages read.
      return rows.length === 1 ? ok(await add(rows[0])) : each(rows, add, deps.localizer);
    },
  },
  updateSeveral: {
    method: "PUT",
    path: "/crm/v2.2/{module}",
    async run(deps, input) {
      const body = await bodyWith(input, "data", ["data"]);
      const rows = rowsOf(body.data);
      const { change } = await writerOf(deps, input, body, true);
      const write = (row: unknown) => {
        const { id } = object(row, "data");
        if (id === undefined || id === null || id === "") {
          const text = errorText("requiredField", "This field is required.");
          throw new ValidationError({ id: [text] }, undefined, "mandatory");
        }
        if (typeof id !== "string") invalid("id");
        return change(id, row, true);
      };
      return each(rows, async (row) => write(row), deps.localizer);
    },
  },
  upsert: {
    method: "POST",
    path: "/crm/v2.2/{module}/upsert",
    async run(deps, input) {
      const body = await bodyWith(input, "data", ["data", "lar_id", "duplicate_check_fields"]);
      const rows = rowsOf(body.data);
      const { add, change, metadata } = await writerOf(deps, input, body, true);
      const checked = checkedFields(metadata, body.duplicate_check_fields);
      const write = async (row: unknown) => {
        const found = await existing(deps.records, metadata, checked, decodeInput(row, metadata));
        const { data } = found ? await change(found.id, row) : await add(row);
        return {
          data: data.map((result) => ({
            ...result,
            action: found ? ("update" as const) : ("insert" as const),
            duplicate_field: found?.field ?? null,
          })),
        };
      };
      return each(rows, write, deps.localizer);
    },
  },
  update: {
    method: "PUT",
    path: "/crm/v2.2/{module}/{recordId}",
    async run(deps, input) {
      const body = await bodyWith(input, "data", ["data", "seen"]);
      if (!Array.isArray(body.data) || body.data.length !== 1)
        invalid("data", errorText("sendOneRecord", "Send exactly one record."));
      const { change } = await writerOf(deps, input, body, true);
      return ok(await change(recordIdOf(input), body.data[0]));
    },
  },
  delete: {
    method: "DELETE",
    path: "/crm/v2.2/{module}/{recordId}",
    async run({ records }, input) {
      const ids = [recordIdOf(input)];
      // The path alone says what is deleted, so a body changes nothing but the revision.
      const body = object((await bodyOf(input)) ?? {}, "data");
      await records.delete(moduleOf(input), ids, ...writeOptions(body));
      return ok(encodeWriteResult(ids, "record deleted"));
    },
  },
  deletePreview: {
    method: "POST",
    path: "/crm/v2.2/{module}/actions/delete_preview",
    async run({ records }, input) {
      const ids = idsOf(await bodyWith(input, "ids", ["ids"]));
      return ok((await records.previewDelete?.(moduleOf(input), ids)) ?? { related: [] });
    },
  },
  massDelete: {
    method: "POST",
    path: "/crm/v2.2/{module}/actions/mass_delete",
    async run({ records }, input) {
      const body = await bodyWith(input, "ids", ["ids"]);
      const ids = idsOf(body);
      await records.delete(moduleOf(input), ids, ...writeOptions(body));
      return ok(encodeWriteResult(ids, "record is deleted"));
    },
  },
  massUpdate: {
    method: "POST",
    path: "/crm/v2.2/{module}/actions/mass_update",
    async run({ records }, input) {
      const module = moduleOf(input);
      const body = await bodyWith(input, "data", ["data", "ids"]);
      const ids = idsOf(body);
      if (!Array.isArray(body.data) || body.data.length !== 1)
        invalid("data", errorText("sendOneRecord", "Send exactly one record."));
      const metadata = await records.getModule(module);
      await records.massUpdate(
        module,
        ids,
        decodeInput(body.data[0], metadata),
        ...writeOptions(body),
      );
      return ok(encodeWriteResult(ids, "record updated"));
    },
  },
  changeOwner: {
    method: "POST",
    path: "/crm/v2.2/{module}/actions/change_owner",
    async run({ records }, input) {
      const body = await bodyWith(input, "ids", ["ids", "owner", "remove_team"]);
      const ids = idsOf(body);
      const owner = object(body.owner, "Owner");
      referenceKeys(owner, ["id", "name", "email"], "Owner");
      if (typeof owner.id !== "string") invalid("Owner");
      const { remove_team: removeTeam = false } = body;
      if (typeof removeTeam !== "boolean") invalid("remove_team");
      const [options] = writeOptions(body);
      await records.changeOwner(
        moduleOf(input),
        ids,
        owner.id,
        ...(removeTeam ? [{ ...options, removeTeam }] : options ? [options] : []),
      );
      return ok(encodeWriteResult(ids, "owner is successfully updated"));
    },
  },
  ...kanbanViewOperations,
  ...customizationOperations,
  ...customViewOperations,
} satisfies Record<string, Operation>;

export function operationPath(
  operation: Pick<Operation, "path">,
  params: Record<string, string> = {},
): string {
  return operation.path.replace(/\{([^}]+)\}/g, (_match, key: string) =>
    encodeURIComponent(params[key] || invalid(key)),
  );
}
