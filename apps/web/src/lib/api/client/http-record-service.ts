import type {
  ConversionTarget,
  ConvertLeadResult,
  ConvertTarget,
  DeduplicateResult,
  DeletePreview,
  DuplicateGroup,
  GroupSummary,
  LinesPreview,
  ListQuery,
  ListResult,
  ListView,
  ListViewSummary,
  ModuleApiName,
  ModuleMetadata,
  ModuleReadProjection,
  ModuleViewsChange,
  OfferedFlow,
  ProductPriceBooks,
  RecordData,
  RecordHistoryPage,
  RecordHistoryQuery,
  RecordId,
  RecordInput,
  RecordService,
  RecordWriteOptions,
  SearchGroup,
  TaxDefinition,
  ViewUserStateChange,
} from "@crm/core/records";
import {
  type BookingPreferences,
  type BookingSettings,
  type BookingSlot,
  SERVICES,
} from "@crm/core/records/booking";
import type { GuidedProduct } from "@crm/core/records/cpq";
import { PROJECTS } from "@crm/core/records/projects";
import type { RetireServiceInput } from "@crm/core/records/retire-service";
import {
  decodeActivitySummaries,
  decodeCurrency,
  decodeField,
  decodeList,
  decodeModule,
  decodeRecord,
  decodeView,
  decodeViewSummary,
  encodeActivityFilter,
  encodeCampaignFilter,
  encodeCriteria,
  encodeInput,
  encodeRelatedModules,
  encodeSystemFilters,
  encodeViewInput,
  invalid,
} from "@/lib/api/wire/codec";
import { SchemaRevisionMismatchError, UnexpectedApiError } from "@/lib/api/wire/errors";
import {
  decodeKanbanView,
  encodeKanbanViewInput,
  type WireKanbanViewsResponse,
} from "@/lib/api/wire/kanban-views";
import { encodeListSettings } from "@/lib/api/wire/list-settings";
import { operationPath, operations } from "@/lib/api/wire/operations";
import {
  decodeTimelinesPage,
  encodeTimelineQuery,
  type WireTimelinesResponse,
} from "@/lib/api/wire/timelines";
import type {
  WireBulkResponse,
  WireCountResponse,
  WireCurrenciesResponse,
  WireField,
  WireFieldsResponse,
  WireLayout,
  WireLayoutsResponse,
  WireModuleResponse,
  WireRecordResponse,
  WireUsersResponse,
  WireViewResponse,
  WireViewsResponse,
} from "@/lib/api/wire/types";
import type { ShareSubjects } from "@/lib/share-subjects";
import type { ApiFetchFn } from "./fetch";
import { apiFetch } from "./fetch";

export type OrgMember = {
  userId: string;
  name: string;
  email: string;
  /** Left the organisation or not pickable by this user: show the name, never offer it. */
  inactive?: boolean;
};

export type ViewSummary = ListViewSummary;

/**
 * A module with what the settings know of its fields and layout. Its views are left out: the API
 * gives each one separately, dozens of requests that no reader of the module needs.
 */
export type ModuleSettings = Omit<ModuleReadProjection, "views">;

export type ClientRecordService = RecordService & {
  invalidate?(module: ModuleApiName): void;
  /** Lists that differ in their filters only, read with one request. */
  listTogether?(module: ModuleApiName, queries: readonly ListQuery[]): Promise<ListResult[]>;
  getModuleProjection?(module: ModuleApiName): Promise<ModuleSettings>;
  listViewSummaries(module: ModuleApiName): Promise<readonly ViewSummary[]>;
  listUsers(): Promise<readonly OrgMember[]>;
  /** The user's own favourite, default and last use; absent where nothing can keep them. */
  changeViewState?(
    module: ModuleApiName,
    viewId: string,
    change: ViewUserStateChange,
  ): Promise<void>;
  /** Likewise what holds for the views of a module together. */
  changeModuleViews?(module: ModuleApiName, change: ModuleViewsChange): Promise<void>;
  listViewShareSubjects?(): Promise<ShareSubjects>;
  /** Locks a ready-made view for everybody but administrators, or opens it again. */
  lockReadyView?(module: ModuleApiName, viewId: string, locked: boolean): Promise<void>;
  /** A project with the milestones and tasks of a template (ADR 0044). */
  projectFromTemplate?(templateId: RecordId, input: RecordInput): Promise<{ id: RecordId }>;
  saveProjectAsTemplate?(
    projectId: RecordId,
    input: { name: string; description?: string | null },
  ): Promise<{ id: RecordId }>;
  /** Takes a service out of use, with the appointments that were to follow if asked. */
  retireService?(serviceId: RecordId, input: RetireServiceInput): Promise<{ cancelled: number }>;
  /** Optional for in-memory screen fixtures; HTTP clients always supply this reader. */
  listHistory?(
    module: ModuleApiName,
    recordId: RecordId,
    query: RecordHistoryQuery,
  ): Promise<RecordHistoryPage>;
};

export type HttpRecordService = ClientRecordService & {
  invalidate(module: ModuleApiName): void;
  getModuleProjection(module: ModuleApiName): Promise<ModuleSettings>;
  listHistory(
    module: ModuleApiName,
    recordId: RecordId,
    query: RecordHistoryQuery,
  ): Promise<RecordHistoryPage>;
};

export type HttpRecordServiceOptions = {
  orgSlug: string;
  fetch?: ApiFetchFn;
};

const VIEW_PAGE_SIZE = "200";

function queryString(query: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, value);
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

function requiredWire<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`${label} is missing from the API response.`);
  return value;
}

function listBody(
  query: Pick<
    ListQuery,
    | "filters"
    | "search"
    | "activityFilter"
    | "campaignFilter"
    | "systemFilters"
    | "relatedModules"
    | "includeActivitySummary"
  >,
): unknown | undefined {
  const body: import("../wire/types").WireRestrictions = {};
  if (query.systemFilters !== undefined)
    body.system_filters = encodeSystemFilters(query.systemFilters);
  if (query.relatedModules !== undefined)
    body.related_modules = encodeRelatedModules(query.relatedModules);
  if (query.campaignFilter !== undefined)
    body.campaign_filter = encodeCampaignFilter(query.campaignFilter);
  if (query.activityFilter !== undefined)
    body.activity_filter = encodeActivityFilter(query.activityFilter);
  if (query.includeActivitySummary !== undefined)
    body.include_activity_summary = query.includeActivitySummary;
  if (query.filters) body.filters = encodeCriteria(query.filters);
  if (query.search !== undefined) body.search = query.search;
  return Object.keys(body).length ? body : undefined;
}

function projectList(result: ListResult, query: ListQuery): ListResult {
  if (query.fields === undefined) return result;
  const allowed = new Set(query.fields.length === 0 ? ["id"] : ["id", ...query.fields]);
  return {
    ...result,
    records: result.records.map((record) => ({
      id: record.id,
      fields: Object.fromEntries(
        Object.entries(record.fields).filter(([name]) => allowed.has(name)),
      ),
    })),
  };
}

function listQueryParams(query: ListQuery): Record<string, string | undefined> {
  return {
    cvid: query.viewId,
    page: String(query.page),
    per_page: String(query.perPage),
    ...(query.sort ? { sort_by: query.sort.field, sort_order: query.sort.order } : {}),
    ...(query.fields?.length ? { fields: query.fields.join(",") } : {}),
  };
}

function decodeViewSummaries(views: WireViewsResponse["custom_views"]): readonly ViewSummary[] {
  return views.map(decodeViewSummary);
}

/** Terminal for this load: React Query must not start another retry pair. */
export class ModuleMetadataLoadError extends UnexpectedApiError {
  override name = "ModuleMetadataLoadError";
  constructor() {
    super(409);
    this.message = "Module metadata changed while loading. Refresh to try again.";
  }
}

type RevisionResponse<T> = T & { revision: string };

type ModuleWireBundle = {
  revision: string;
  module: WireModuleResponse["modules"][number];
  fields: readonly WireField[];
  layout: WireLayout;
};

type ModuleLoadState = {
  revision: string | null;
  inflight: Promise<ModuleWireBundle> | null;
};

function metadataFromWire(bundle: ModuleWireBundle): ModuleMetadata {
  // Decode surface flags, column placement and business-card selection together.
  return decodeModule(bundle.module, [...bundle.fields], bundle.layout);
}

export function createHttpRecordService({
  orgSlug,
  fetch: fetchImpl = (path, options) => apiFetch(orgSlug, path, options),
}: HttpRecordServiceOptions): HttpRecordService {
  const moduleState = new Map<ModuleApiName, ModuleLoadState>();
  const bundles = new Map<ModuleApiName, Map<string, ModuleWireBundle>>();
  const viewReads = new Map<string, Promise<ListView>>();
  /** A read that began before a change may carry the old view, so nobody may join it afterwards. */
  const viewChange = async <T>(change: Promise<T>): Promise<T> => {
    try {
      return await change;
    } finally {
      viewReads.clear();
    }
  };

  function invalidate(module: ModuleApiName): void {
    moduleState.delete(module);
    bundles.delete(module);
  }

  const request = (
    path: string,
    options: { method?: string; body?: unknown; signal?: AbortSignal; read?: boolean } = {},
  ) =>
    fetchImpl(path, options).catch((error: unknown) => {
      if (error instanceof SchemaRevisionMismatchError) {
        // Mutations are never replayed. The form retains its draft and prompts a refresh.
        const url = new URL(path, "http://client.local");
        for (const module of moduleState.keys()) {
          if (
            url.searchParams.get("module") === module ||
            url.pathname.split("/")[3] === encodeURIComponent(module)
          )
            invalidate(module);
        }
      }
      throw error;
    });

  function moduleLoadState(module: ModuleApiName): ModuleLoadState {
    let state = moduleState.get(module);
    if (!state) {
      state = { revision: null, inflight: null };
      moduleState.set(module, state);
    }
    return state;
  }

  async function loadModuleWire(module: ModuleApiName): Promise<ModuleWireBundle> {
    const state = moduleLoadState(module);
    const cached = state.revision ? bundles.get(module)?.get(state.revision) : undefined;
    if (cached) return cached;
    if (state.inflight) return state.inflight;

    state.inflight = (async () => {
      const modulePath = operationPath(operations.module, { module });
      const fieldsPath = operationPath(operations.fields, { module });
      const layoutsPath = operationPath(operations.layouts, { module });
      for (let attempt = 0; attempt < 2; attempt++) {
        const [moduleBody, fieldsBody, layoutsBody] = await Promise.all([
          request(modulePath) as Promise<RevisionResponse<WireModuleResponse>>,
          request(
            `${fieldsPath}${queryString({ module })}`,
          ) as Promise<RevisionResponse<WireFieldsResponse> | null>,
          request(
            `${layoutsPath}${queryString({ module })}`,
          ) as Promise<RevisionResponse<WireLayoutsResponse> | null>,
        ]);
        const revision = moduleBody.revision;
        if (
          typeof revision !== "string" ||
          !/^[A-Za-z0-9._:-]{1,64}$/.test(revision) ||
          revision !== fieldsBody?.revision ||
          revision !== layoutsBody?.revision
        ) {
          if (attempt === 0) continue;
          throw new ModuleMetadataLoadError();
        }
        const fields = fieldsBody?.fields ?? [];
        const layout = layoutsBody?.layouts?.[0];
        if (!layout) throw new Error("Module layout is missing from the API response.");
        return {
          revision,
          module: requiredWire(moduleBody.modules[0], "Module"),
          fields,
          layout,
        };
      }
      throw new Error("Unable to load module metadata.");
    })()
      .then((bundle) => {
        if (moduleState.get(module) !== state) return loadModuleWire(module);
        state.revision = bundle.revision;
        bundles.set(module, new Map([[bundle.revision, bundle]]));
        state.inflight = null;
        return bundle;
      })
      .catch((error) => {
        state.inflight = null;
        throw error;
      });

    return state.inflight;
  }

  async function loadModuleMetadata(module: ModuleApiName): Promise<ModuleMetadata> {
    return metadataFromWire(await loadModuleWire(module));
  }

  /** The page of a list as it was answered; without a body nothing was found. */
  async function listAnswer(
    module: ModuleApiName,
    query: ListQuery,
    body: WireBulkResponse | null,
    metadata: Awaited<ReturnType<typeof loadModuleMetadata>>,
  ) {
    if (!body) {
      let sort = query.sort;
      if (!sort) {
        const view = await service.getView(module, query.viewId);
        sort = view.sort ?? { field: "id", order: "desc" };
      }
      return projectList(
        {
          records: [],
          ...(query.includeActivitySummary ? { activitySummaries: {} } : {}),
          page: query.page,
          perPage: query.perPage,
          moreRecords: false,
          sort,
        },
        query,
      );
    }
    return projectList(
      {
        ...decodeList(body.data, body.info, metadata),
        ...(body.activity_summaries === undefined
          ? {}
          : { activitySummaries: decodeActivitySummaries(body.activity_summaries) }),
        ...(body.shared_records ? { shared: body.shared_records } : {}),
      },
      query,
    );
  }

  const service: HttpRecordService = {
    invalidate,
    async search(query) {
      return (await request(operationPath(operations.search), {
        method: operations.search.method,
        read: true,
        body: { ...query, ...(query.filters ? { filters: encodeCriteria(query.filters) } : {}) },
      })) as readonly SearchGroup[];
    },
    async findDuplicateGroups(module, fields) {
      return (await request(operationPath(operations.duplicateGroups, { module }), {
        method: operations.duplicateGroups.method,
        read: true,
        body: { fields },
      })) as readonly DuplicateGroup[];
    },
    async merge(module, input) {
      const metadata = await loadModuleMetadata(module);
      return (await request(operationPath(operations.merge, { module }), {
        method: operations.merge.method,
        body: { ...input, values: encodeInput(input.values, metadata) },
      })) as RecordData;
    },
    async convertLead(leadId, input) {
      const target = async (module: string, value: ConvertTarget | undefined) => {
        if (!value) return undefined;
        const metadata = await loadModuleMetadata(module);
        return "reuseId" in value
          ? {
              reuseId: value.reuseId,
              ...(value.update ? { update: encodeInput(value.update, metadata) } : {}),
            }
          : { create: encodeInput(value.create, metadata) };
      };
      const [account, contact, deal] = await Promise.all([
        target("Accounts", input.account),
        target("Contacts", input.contact),
        target("Deals", input.deal),
      ]);
      return (await request(
        operationPath(operations.convertLead, { module: "Leads", recordId: leadId }),
        {
          method: operations.convertLead.method,
          body: { account, contact, deal, contactRole: input.contactRole ?? undefined },
        },
      )) as ConvertLeadResult;
    },
    async convertDocument(source, id, target) {
      const path = operationPath(operations.convertLead, { module: source, recordId: id });
      const result = (await request(`${path}?target=${target}`, {
        method: operations.convertLead.method,
      })) as { id: string };
      return result.id;
    },
    async conversionTargets(source, id) {
      const path = operationPath(operations.conversionTargets, { module: source, recordId: id });
      const result = await request(path, { method: operations.conversionTargets.method });
      return (result as { targets: ConversionTarget[] }).targets;
    },
    async priceBooksOf(productId) {
      const path = operationPath(operations.priceBooks, {
        module: "Products",
        recordId: productId,
      });
      return (await request(path, { method: operations.priceBooks.method })) as ProductPriceBooks;
    },
    async previewLines(module, { id, cloneFrom, input }) {
      const metadata = await loadModuleMetadata(module);
      return (await request(operationPath(operations.previewLines, { module }), {
        method: operations.previewLines.method,
        body: { id, clone_from: cloneFrom, data: encodeInput(input, metadata) },
      })) as LinesPreview;
    },
    async guidedFlows(module) {
      const path = operationPath(operations.guidedFlows, { module });
      const body = await request(path, { method: operations.guidedFlows.method });
      return (body as { guided_flows: OfferedFlow[] }).guided_flows;
    },
    async guidedProducts(module, flow, answers) {
      return (await request(operationPath(operations.guidedProducts, { module }), {
        method: operations.guidedProducts.method,
        body: { flow, answers },
      })) as { products: GuidedProduct[]; total: number };
    },
    async bookingSettings() {
      const result = await request(operationPath(operations.bookingSettings), {
        method: operations.bookingSettings.method,
      });
      return (result as { booking: BookingSettings }).booking;
    },
    async saveBookingPreferences(preferences) {
      const result = await request(operationPath(operations.saveBookingSettings), {
        method: operations.saveBookingSettings.method,
        body: { preferences },
      });
      return (result as { preferences: BookingPreferences }).preferences;
    },
    async bookingTimes(serviceId, { from, to, exceptId }) {
      const path = operationPath(operations.bookingTimes, {
        module: SERVICES,
        recordId: serviceId,
      });
      const query = queryString({ from, to, ...(exceptId ? { except: exceptId } : {}) });
      const result = await request(`${path}${query}`, { method: operations.bookingTimes.method });
      return (result as { times: BookingSlot[] }).times;
    },
    async pendingAppointments(serviceId, from) {
      const path = operationPath(operations.pendingAppointments, {
        module: SERVICES,
        recordId: serviceId,
      });
      const result = await request(`${path}${queryString({ from })}`, {
        method: operations.pendingAppointments.method,
      });
      return (result as { ids: RecordId[] }).ids;
    },
    async projectFromTemplate(templateId, input) {
      const path = operationPath(operations.projectFromTemplate, { module: PROJECTS });
      return (await request(path, {
        method: operations.projectFromTemplate.method,
        body: {
          template_id: templateId,
          data: [encodeInput(input, await loadModuleMetadata(PROJECTS))],
        },
      })) as { id: RecordId };
    },
    async saveProjectAsTemplate(projectId, input) {
      const path = operationPath(operations.saveProjectAsTemplate, {
        module: PROJECTS,
        recordId: projectId,
      });
      return (await request(path, {
        method: operations.saveProjectAsTemplate.method,
        body: input,
      })) as { id: RecordId };
    },
    async retireService(serviceId, input) {
      const path = operationPath(operations.retireService, {
        module: SERVICES,
        recordId: serviceId,
      });
      return (await request(path, { method: operations.retireService.method, body: input })) as {
        cancelled: number;
      };
    },
    async listTaxes() {
      const result = await request(operationPath(operations.taxes), {
        method: operations.taxes.method,
      });
      return (result as { taxes: TaxDefinition[] }).taxes;
    },
    async saveTaxes(taxes) {
      const result = await request(operationPath(operations.saveTaxes), {
        method: operations.saveTaxes.method,
        body: { taxes },
      });
      return (result as { taxes: TaxDefinition[] }).taxes;
    },
    async deduplicate(module, fields) {
      return (await request(operationPath(operations.deduplicate, { module }), {
        method: operations.deduplicate.method,
        body: { fields },
      })) as DeduplicateResult;
    },
    async getHomeCurrency() {
      const body = (await request(operationPath(operations.currencies), {
        method: operations.currencies.method,
      })) as WireCurrenciesResponse | null;
      const currencies = body?.currencies;
      if (!Array.isArray(currencies)) invalid("currencies");
      return decodeCurrency(requiredWire(currencies[0], "Currency"));
    },
    getModule: loadModuleMetadata,

    async getModuleProjection(module: ModuleApiName): Promise<ModuleSettings> {
      const bundle = await loadModuleWire(module);
      const metadata = metadataFromWire(bundle);
      const fields = bundle.fields.map((field) => ({
        ...decodeField(field),
        id: field.id,
        custom: field.custom_field,
      }));
      return {
        ...metadata,
        revision: bundle.revision,
        layoutId: bundle.layout.id,
        fields,
      };
    },

    async listViews(module: ModuleApiName): Promise<readonly ListView[]> {
      const summaries = await service.listViewSummaries(module);
      return Promise.all(summaries.map((summary) => service.getView(module, summary.id)));
    },

    async listViewSummaries(module: ModuleApiName): Promise<readonly ViewSummary[]> {
      const path = operationPath(operations.views, { module });
      const summaries: ViewSummary[] = [];
      for (let page = 1; ; page++) {
        const body = (await request(
          `${path}${queryString({ module, page: String(page), per_page: VIEW_PAGE_SIZE })}`,
        )) as WireViewsResponse | null;
        if (!body) break;
        summaries.push(...decodeViewSummaries(body.custom_views));
        if (!body.info.more_records) break;
      }
      return summaries;
    },

    getView(module: ModuleApiName, viewId: string): Promise<ListView> {
      // Screen parts that ask for the same view at once share one request; later reads ask again.
      const key = `${module}\u0000${viewId}`;
      const pending = viewReads.get(key);
      if (pending) return pending;
      const path = operationPath(operations.view, { module, viewId });
      const read = (async () => {
        const body = (await request(`${path}${queryString({ module })}`)) as WireViewResponse;
        return decodeView(requiredWire(body.custom_views[0], "View"));
      })().finally(() => {
        if (viewReads.get(key) === read) viewReads.delete(key);
      });
      viewReads.set(key, read);
      return read;
    },

    async createView(module, input) {
      const body = (await request(
        `${operationPath(operations.createView)}${queryString({ module })}`,
        {
          method: operations.createView.method,
          body: { custom_views: [encodeViewInput(input)] },
        },
      )) as WireViewResponse;
      return decodeView(requiredWire(body.custom_views[0], "View"));
    },

    async updateView(module, viewId, input) {
      const path = operationPath(operations.updateView, { viewId });
      const body = (await viewChange(
        request(`${path}${queryString({ module })}`, {
          method: operations.updateView.method,
          body: { custom_views: [encodeViewInput(input)] },
        }),
      )) as WireViewResponse;
      return decodeView(requiredWire(body.custom_views[0], "View"));
    },

    async deleteView(module, viewId) {
      const path = operationPath(operations.deleteView, { viewId });
      await viewChange(
        request(`${path}${queryString({ module })}`, { method: operations.deleteView.method }),
      );
    },

    async changeViewState(module, viewId, change) {
      const path = operationPath(operations.viewState, { viewId });
      await viewChange(
        request(`${path}${queryString({ module })}`, {
          method: operations.viewState.method,
          body: {
            ...(change.favorite === undefined ? {} : { favorite: change.favorite }),
            ...(change.isDefault === undefined ? {} : { default: change.isDefault }),
            ...(change.used ? { used: true } : {}),
            ...(change.saveFilter ? { save_filter: change.saveFilter } : {}),
            ...(change.deleteFilter ? { delete_filter: change.deleteFilter } : {}),
            ...(change.tab ? { tab: change.tab } : {}),
            ...(change.sort === undefined ? {} : { sort: change.sort }),
            ...(change.settings ? { settings: encodeListSettings(change.settings) } : {}),
          },
        }),
      );
    },

    async changeModuleViews(module, { asDropdown, settings, carried, carriedSettings }) {
      const path = operationPath(operations.viewStates);
      await viewChange(
        request(`${path}${queryString({ module })}`, {
          method: operations.viewStates.method,
          body: {
            ...(asDropdown === undefined ? {} : { as_dropdown: asDropdown }),
            ...(settings ? { settings: encodeListSettings(settings) } : {}),
            ...(carried
              ? {
                  carried: carried.map(({ viewId, settings: own, ...item }) => ({
                    id: viewId,
                    ...item,
                    ...(own ? { settings: encodeListSettings(own) } : {}),
                  })),
                }
              : {}),
            ...(carriedSettings && Object.keys(carriedSettings).length
              ? { carried_settings: encodeListSettings(carriedSettings) }
              : {}),
          },
        }),
      );
    },

    async lockReadyView(module, viewId, locked) {
      const path = operationPath(operations.viewLock, { viewId });
      const { method } = operations.viewLock;
      await viewChange(request(`${path}${queryString({ module })}`, { method, body: { locked } }));
    },

    listViewShareSubjects: async () =>
      (await request(operationPath(operations.viewShareSubjects))) as ShareSubjects,

    async list(module: ModuleApiName, query: ListQuery) {
      const metadata = await loadModuleMetadata(module);
      const wireQuery: ListQuery =
        query.fields === undefined
          ? { ...query, fields: metadata.fields.map((field) => field.apiName) }
          : query;
      const path = operationPath(operations.bulk, { module });
      const restrictions = listBody(query);
      const body = (await request(`${path}${queryString(listQueryParams(wireQuery))}`, {
        method: operations.bulk.method,
        read: true,
        ...(restrictions === undefined ? {} : { body: restrictions }),
      })) as WireBulkResponse | null;
      return listAnswer(module, query, body, metadata);
    },

    async listTogether(module: ModuleApiName, queries: readonly ListQuery[]) {
      const [first] = queries;
      if (!first) return [];
      const metadata = await loadModuleMetadata(module);
      const { filters: _, ...common } = first;
      const wireQuery: ListQuery = {
        ...common,
        fields: common.fields ?? metadata.fields.map((field) => field.apiName),
      };
      const body = (await request(
        `${operationPath(operations.lists, { module })}${queryString(listQueryParams(wireQuery))}`,
        {
          method: operations.lists.method,
          read: true,
          body: {
            ...(listBody(common) ?? {}),
            lists: queries.map(({ filters }) => (filters ? encodeCriteria(filters) : null)),
          },
        },
      )) as { lists: readonly (WireBulkResponse | null)[] };
      return Promise.all(
        queries.map((query, index) =>
          listAnswer(module, query, body.lists[index] ?? null, metadata),
        ),
      );
    },

    async summarize(module, query) {
      const body = (await request(
        `${operationPath(operations.summarize, { module })}${queryString({ cvid: query.viewId, group_by: query.groupBy, sum: query.sum, interval: query.interval, aggregate: query.aggregate })}`,
        {
          method: operations.summarize.method,
          read: true,
          body: listBody(query),
        },
      )) as { groups: readonly GroupSummary[] };
      return body.groups;
    },

    async count(
      module: ModuleApiName,
      query: Pick<
        ListQuery,
        | "viewId"
        | "filters"
        | "search"
        | "activityFilter"
        | "campaignFilter"
        | "systemFilters"
        | "relatedModules"
      >,
    ): Promise<number> {
      const path = operationPath(operations.count, { module });
      const restrictions = listBody(query);
      const body = (await request(`${path}${queryString({ cvid: query.viewId })}`, {
        method: operations.count.method,
        read: true,
        ...(restrictions === undefined ? {} : { body: restrictions }),
      })) as WireCountResponse;
      return body.count;
    },

    async get(module: ModuleApiName, id: RecordId): Promise<RecordData> {
      const path = operationPath(operations.record, { module, recordId: id });
      const metadata = await loadModuleMetadata(module);
      const body = (await request(path)) as WireRecordResponse;
      return decodeRecord(requiredWire(body.data[0], "Record"), metadata);
    },

    async create(
      module: ModuleApiName,
      input: RecordInput,
      options?: RecordWriteOptions,
    ): Promise<RecordData> {
      const metadata = await loadModuleMetadata(module);
      const path = operationPath(operations.create, { module });
      const write = (await request(path, {
        method: operations.create.method,
        body: {
          data: [encodeInput(input, metadata)],
          ...(options?.cloneFrom ? { clone_from: options.cloneFrom } : {}),
        },
      })) as import("../wire/types").WireWriteResult;
      return service.get(module, requiredWire(write.data[0], "Created record").details.id);
    },

    async update(module: ModuleApiName, id: RecordId, input: RecordInput): Promise<RecordData> {
      const metadata = await loadModuleMetadata(module);
      const path = operationPath(operations.update, { module, recordId: id });
      const write = (await request(path, {
        method: operations.update.method,
        body: { data: [encodeInput(input, metadata)] },
      })) as import("../wire/types").WireWriteResult;
      return service.get(module, requiredWire(write.data[0], "Updated record").details.id);
    },

    async previewDelete(module, ids) {
      const path = operationPath(operations.deletePreview, { module });
      return (await request(path, {
        method: operations.deletePreview.method,
        body: { ids },
      })) as DeletePreview;
    },

    async delete(module: ModuleApiName, ids: readonly RecordId[]): Promise<void> {
      if (ids.length === 1) {
        const path = operationPath(operations.delete, { module, recordId: ids[0] as string });
        await request(path, { method: operations.delete.method });
      } else {
        const path = operationPath(operations.massDelete, { module });
        await request(path, { method: operations.massDelete.method, body: { ids } });
      }
    },

    async massUpdate(module, ids, input) {
      const metadata = await loadModuleMetadata(module);
      const path = operationPath(operations.massUpdate, { module });
      await request(path, {
        method: operations.massUpdate.method,
        body: { data: [encodeInput(input, metadata)], ids },
      });
    },

    async changeOwner(module, ids, ownerId, options) {
      const path = operationPath(operations.changeOwner, { module });
      await request(path, {
        method: operations.changeOwner.method,
        body: {
          ...{ ids, owner: { id: ownerId } },
          ...(options?.removeTeam ? { remove_team: true } : {}),
        },
      });
    },

    async listKanbanViews(module) {
      const body = (await request(
        `${operationPath(operations.kanbanViews)}${queryString({ module })}`,
      )) as WireKanbanViewsResponse;
      return body.kanban_views.map(decodeKanbanView);
    },

    async getKanbanView(module, id) {
      const path = operationPath(operations.kanbanView, { viewId: id });
      const body = (await request(`${path}${queryString({ module })}`)) as WireKanbanViewsResponse;
      return decodeKanbanView(requiredWire(body.kanban_views[0], "Kanban view"));
    },

    async createKanbanView(module, input) {
      const body = (await request(
        `${operationPath(operations.createKanbanView)}${queryString({ module })}`,
        {
          method: operations.createKanbanView.method,
          body: { kanban_views: [encodeKanbanViewInput(input)] },
        },
      )) as WireKanbanViewsResponse;
      return decodeKanbanView(requiredWire(body.kanban_views[0], "Kanban view"));
    },

    async updateKanbanView(module, id, input) {
      const path = operationPath(operations.updateKanbanView, { viewId: id });
      const body = (await request(`${path}${queryString({ module })}`, {
        method: operations.updateKanbanView.method,
        body: { kanban_views: [encodeKanbanViewInput(input)] },
      })) as WireKanbanViewsResponse;
      return decodeKanbanView(requiredWire(body.kanban_views[0], "Kanban view"));
    },

    async listHistory(module, recordId, query) {
      const path = `/crm/v9/${encodeURIComponent(module)}/${encodeURIComponent(recordId)}/timelines`;
      const params = encodeTimelineQuery({
        perPage: query.perPage,
        pageToken: query.pageToken ?? null,
        modules: query.modules?.length ? [...query.modules] : undefined,
        actorId: query.actorId,
        from: query.from,
        to: query.to,
        sources: query.sources?.length ? [...query.sources] : undefined,
      });
      return decodeTimelinesPage(
        (await request(`${path}?${params}`)) as WireTimelinesResponse | null,
      );
    },

    async listUsers(): Promise<readonly OrgMember[]> {
      const path = operationPath(operations.users, {});
      const members: OrgMember[] = [];
      for (let page = 1; ; page++) {
        const body = (await request(
          `${path}${queryString({ type: "AllUsers", page: String(page), per_page: VIEW_PAGE_SIZE })}`,
        )) as WireUsersResponse | null;
        if (!body) break;
        members.push(
          ...body.users.map((user) => ({
            userId: user.id,
            name: user.full_name,
            email: user.email,
            ...(user.status === "inactive" ? { inactive: true } : {}),
          })),
        );
        if (!body.info.more_records) break;
      }
      return members;
    },
  };

  return service;
}
