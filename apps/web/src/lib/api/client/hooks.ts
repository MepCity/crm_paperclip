"use client";

import type {
  ConversionTarget,
  ConvertibleModule,
  ConvertLeadInput,
  CurrencyDefinition,
  DeduplicateResult,
  DuplicateGroup,
  KanbanView,
  KanbanViewInput,
  ListQuery,
  ListResult,
  ListSettings,
  MergeInput,
  ModuleApiName,
  ModuleListSettings,
  ModuleMetadata,
  ModuleRecordReference,
  ModuleViewsChange,
  RecordData,
  RecordId,
  RecordInput,
  RecordService,
  SavedListFilter,
  SearchQuery,
  SettingsChange,
  SummaryQuery,
  ViewListSettings,
  ViewUserStateChange,
} from "@crm/core/records";
import { RESTRICTED_PREFIX } from "@crm/core/records/restricted";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useNameTranslations, useUiLanguage } from "@/i18n/client-provider";
import { withTranslatedModule } from "@/i18n/name-translations";
import { useModulePermission } from "@/lib/access";
import { anyOfIds } from "@/lib/records/any-of";
import { usePrintContent } from "@/lib/records/print-content";
import { readAllPages } from "./all-pages";
import { readDefaultViewId } from "./default-view";
import type { ModuleSettings, OrgMember, ViewSummary } from "./http-record-service";
import { createHttpTransferClient, type TransferClient } from "./http-transfer-service";
import { usePageRefetchOnMount } from "./page-hydration";
import { useClientRecordService, useOrgSlug } from "./provider";
import {
  apiKeys,
  countQueriesPrefix,
  duplicateGroupsPrefix,
  listQueriesPrefix,
  summarizeQueriesPrefix,
} from "./query-keys";

export function useHomeCurrency(options?: { enabled?: boolean }) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery<CurrencyDefinition>({
    queryKey: apiKeys.homeCurrency(orgSlug),
    queryFn: () => service.getHomeCurrency(),
    enabled: options?.enabled ?? true,
  });
}

/** The picklist values in the reader's language, wherever a screen reads a module. */
function useTranslatedModule<Module extends ModuleMetadata>() {
  const names = useNameTranslations();
  const language = useUiLanguage();
  return useMemo(
    () =>
      names || language !== "en"
        ? (module: Module) => withTranslatedModule(names, language, module)
        : undefined,
    [names, language],
  );
}

export function useModule(module: ModuleApiName, options?: { enabled?: boolean }) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const select = useTranslatedModule<ModuleMetadata & { revision?: string }>();
  return useQuery<ModuleMetadata & { revision?: string }>({
    queryKey: apiKeys.module(orgSlug, module),
    queryFn: () => service.getModule(module),
    refetchOnMount: usePageRefetchOnMount(),
    select,
    enabled: options?.enabled ?? true,
  });
}

export function useModuleProjection(module: ModuleApiName, options?: { enabled?: boolean }) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const select = useTranslatedModule<ModuleSettings>();
  return useQuery<ModuleSettings>({
    queryKey: apiKeys.moduleProjection(orgSlug, module),
    queryFn: () =>
      service.getModuleProjection
        ? service.getModuleProjection(module)
        : (service.getModule(module) as unknown as Promise<ModuleSettings>),
    select,
    enabled: options?.enabled ?? true,
  });
}

/** How long a loaded view list counts as fresh for screen parts mounting after it. */
const VIEWS_FRESH_MS = 10_000;

export function useViews(module: ModuleApiName, options?: { enabled?: boolean }) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery({
    queryKey: apiKeys.views(orgSlug, module),
    queryFn: () => service.listViewSummaries(module),
    refetchOnMount: usePageRefetchOnMount(),
    // Screen parts that mount one after another read the same list; every view change here
    // invalidates it, so a fresh answer is not asked for again on each mount.
    staleTime: VIEWS_FRESH_MS,
    enabled: options?.enabled ?? true,
  });
}

/**
 * Deletes a view and takes it out of the known ones at once: a list opened next picks its view
 * from them, and would ask for the deleted one.
 */
export function useDeleteView(module: ModuleApiName) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const queryClient = useQueryClient();
  return async (id: string) => {
    await service.deleteView?.(module, id);
    const queryKey = apiKeys.views(orgSlug, module);
    // An answer on its way may still name the view.
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<readonly ViewSummary[]>(queryKey, (known) =>
      known?.filter((view) => view.id !== id),
    );
    void queryClient.invalidateQueries({ queryKey });
  };
}

export function useView(module: ModuleApiName, viewId: string, options?: { enabled?: boolean }) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery({
    queryKey: apiKeys.view(orgSlug, module, viewId),
    queryFn: () => service.getView(module, viewId),
    refetchOnMount: usePageRefetchOnMount(),
    enabled: Boolean(viewId) && (options?.enabled ?? true),
  });
}

const filtersAfter = (
  filters: readonly SavedListFilter[],
  { saveFilter, deleteFilter }: ViewUserStateChange,
): readonly SavedListFilter[] => {
  if (!saveFilter) return filters.filter(({ id }) => id !== deleteFilter);
  return filters.some(({ id }) => id === saveFilter.id)
    ? filters.map((item) => (item.id === saveFilter.id ? saveFilter : item))
    : [...filters, saveFilter];
};

/** Saves what the user chose for a view and shows it at once; undefined where it cannot be kept. */
export function useChangeViewState(module: ModuleApiName) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const queryClient = useQueryClient();
  const { changeViewState } = service;
  return useMemo(
    () =>
      changeViewState
        ? (viewId: string, change: ViewUserStateChange, onFailed?: () => void) => {
            const key = apiKeys.views(orgSlug, module);
            queryClient.setQueryData<readonly ViewSummary[]>(key, (views) =>
              views?.map((view) => {
                if (view.id !== viewId)
                  return change.isDefault ? { ...view, userDefault: false } : view;
                return {
                  ...view,
                  ...(change.favorite === undefined ? {} : { favorite: change.favorite }),
                  ...(change.isDefault === undefined ? {} : { userDefault: change.isDefault }),
                  ...(change.saveFilter || change.deleteFilter
                    ? { savedFilters: filtersAfter(view.savedFilters ?? [], change) }
                    : {}),
                  ...(change.used ? { lastUsedAt: new Date().toISOString() } : {}),
                  ...(change.tab ? { tab: change.tab, tabAt: new Date().toISOString() } : {}),
                  ...(change.sort === undefined ? {} : { userSort: change.sort }),
                };
              }),
            );
            const reload = () => queryClient.invalidateQueries({ queryKey: key });
            changeViewState(module, viewId, change).then(
              // What another browser tab saved in the meantime is shown too.
              () => (change.saveFilter || change.deleteFilter ? reload() : undefined),
              // The list goes back to what is stored when the change could not be saved.
              () => {
                onFailed?.();
                return reload();
              },
            );
          }
        : undefined,
    [changeViewState, module, orgSlug, queryClient],
  );
}

/**
 * Saves what the user chose for the views of the module together and shows it at once; undefined
 * where it cannot be kept. The promise fails when it was not saved.
 */
export function useChangeModuleViews(module: ModuleApiName) {
  const orgSlug = useOrgSlug();
  const { changeModuleViews } = useClientRecordService();
  const queryClient = useQueryClient();
  return useMemo(
    () =>
      changeModuleViews
        ? async ({ asDropdown, carried, carriedSettings }: ModuleViewsChange) => {
            const key = apiKeys.views(orgSlug, module);
            const at = (index: number) =>
              new Date(Date.now() - 86_400_000 + index * 1000).toISOString();
            queryClient.setQueryData<readonly ViewSummary[]>(key, (views) =>
              views?.map((view) => {
                const index = carried?.findIndex((item) => item.viewId === view.id) ?? -1;
                const { tab, sort, settings } = carried?.[index] ?? {};
                return {
                  ...view,
                  ...(asDropdown === undefined ? {} : { asDropdown }),
                  ...(tab && !view.tab ? { tab, tabAt: at(index) } : {}),
                  ...(sort && !view.userSort ? { userSort: sort } : {}),
                  ...(settings || carriedSettings
                    ? { settings: { ...carriedSettings, ...settings, ...view.settings } }
                    : {}),
                };
              }),
            );
            try {
              await changeModuleViews(module, {
                ...(asDropdown === undefined ? {} : { asDropdown }),
                ...(carried ? { carried } : {}),
                ...(carriedSettings ? { carriedSettings } : {}),
              });
            } catch (error) {
              void queryClient.invalidateQueries({ queryKey: key });
              throw error;
            }
          }
        : undefined,
    [changeModuleViews, module, orgSlug, queryClient],
  );
}

const settingsAfter = (settings: ListSettings = {}, change: SettingsChange<ListSettings>) =>
  Object.fromEntries(
    Object.entries({ ...settings, ...change }).filter(([, value]) => value !== null),
  ) as ListSettings;

/** Sends one change at a time, so the last one stays; what gathers meanwhile goes as one. */
function inTurn<T extends object>(
  send: (change: T) => Promise<unknown>,
  onFailed: () => void,
  onStored: () => void,
) {
  let waiting: T | undefined;
  let last: Promise<void> = Promise.resolve();
  return (change: T) => {
    const joins = waiting !== undefined;
    waiting = { ...waiting, ...change } as T;
    if (joins) return;
    last = last.then(async () => {
      const next = waiting as T;
      waiting = undefined;
      try {
        await send(next);
        if (!waiting) onStored();
      } catch {
        onFailed();
      }
    });
  };
}

/**
 * How the person set up the lists of a module. A change shows at once and is stored with the
 * account behind it; the settings arrive with the list of views, so reading them asks for nothing.
 */
export function useListSettings(module: ModuleApiName, viewId: string) {
  const orgSlug = useOrgSlug();
  const { changeViewState, changeModuleViews } = useClientRecordService();
  const queryClient = useQueryClient();
  const views = useViews(module).data;
  const own = views?.find(({ id }) => id === viewId)?.settings;
  const any = views?.[0]?.settings;
  // Without a view, or for one that is not listed, only what holds for the module counts.
  const settings = useMemo(() => own ?? ofModuleOnly(any), [own, any]);
  const change = useMemo(() => {
    const key = apiKeys.views(orgSlug, module);
    const withPatch =
      (patch: SettingsChange<ListSettings>, id?: string) =>
      (known: readonly ViewSummary[] | undefined) =>
        known?.map((view) =>
          id === undefined || view.id === id
            ? { ...view, settings: settingsAfter(view.settings, patch) }
            : view,
        );
    const reload = () => void queryClient.invalidateQueries({ queryKey: key });
    // An answer on its way was read before the change: it is dropped, and asked for again after.
    let dropped = false;
    const dropAnswer = () => {
      if (!queryClient.getQueryData(key) || !queryClient.isFetching({ queryKey: key, exact: true }))
        return;
      dropped = true;
      void queryClient.cancelQueries({ queryKey: key, exact: true });
    };
    const stored = () => {
      if (!dropped) return;
      dropped = false;
      reload();
    };
    const sendView = inTurn<SettingsChange<ViewListSettings>>(
      async (patch) => changeViewState?.(module, viewId, { settings: patch }),
      reload,
      stored,
    );
    const sendModule = inTurn<SettingsChange<ModuleListSettings>>(
      async (patch) => changeModuleViews?.(module, { settings: patch }),
      reload,
      stored,
    );
    return {
      ofView(patch: SettingsChange<ViewListSettings>) {
        dropAnswer();
        queryClient.setQueryData(key, withPatch(patch, viewId));
        sendView(patch);
      },
      ofModule(patch: SettingsChange<ModuleListSettings>) {
        dropAnswer();
        queryClient.setQueryData(key, withPatch(patch));
        // The page size counts for the lists of the other modules too.
        if (patch.perPage !== undefined)
          queryClient.setQueriesData(
            {
              predicate: ({ queryKey: [, org, , , part, ...rest] }) =>
                org === orgSlug && part === "views" && rest.length === 0,
            },
            withPatch({ perPage: patch.perPage }),
          );
        sendModule(patch);
      },
    };
  }, [orgSlug, module, viewId, queryClient, changeViewState, changeModuleViews]);
  return { settings, change };
}
const ofModuleOnly = ({ presentation, filterOpen, perPage }: ListSettings = {}): ListSettings => ({
  ...(presentation === undefined ? {} : { presentation }),
  ...(filterOpen === undefined ? {} : { filterOpen }),
  ...(perPage === undefined ? {} : { perPage }),
});

async function readListPages(
  service: Pick<RecordService, "list" | "count">,
  module: ModuleApiName,
  query: ListQuery,
): Promise<ListResult> {
  const { pages, records } = await readAllPages(
    (page) => service.list(module, { ...query, page }),
    (record) => record.id,
    () => service.count(module, query),
  );
  return {
    ...(pages[0] as ListResult),
    records,
    shared: Object.assign({}, ...pages.map(({ shared }) => shared)),
    activitySummaries: Object.assign({}, ...pages.map((page) => page.activitySummaries)),
    moreRecords: false,
  };
}

export function useRecordList(
  module: ModuleApiName,
  query: ListQuery,
  options?: { enabled?: boolean },
) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const printing = usePrintContent();
  const key = apiKeys.list(orgSlug, module, query);
  return useQuery({
    queryKey: printing ? [...key, "print"] : key,
    queryFn: () =>
      printing
        ? readListPages(service, module, { ...query, page: 1 })
        : service.list(module, query),
    refetchOnMount: usePageRefetchOnMount(),
    placeholderData: (previousData, previousQuery) => {
      if (previousQuery?.queryKey?.[1] !== orgSlug) return undefined;
      return previousData;
    },
    enabled: options?.enabled ?? Boolean(query.viewId),
  });
}

/** Loads every page of a list (until `moreRecords` is false) as one query under the list key prefix. */
export function useAllRecordPages(
  module: ModuleApiName,
  query: Omit<ListQuery, "page">,
  options?: { enabled?: boolean },
) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery({
    queryKey: [...apiKeys.list(orgSlug, module, { ...query, page: 1 }), "all-pages"],
    queryFn: async () => (await readListPages(service, module, { ...query, page: 1 })).records,
    enabled: options?.enabled ?? Boolean(query.viewId),
  });
}

const NAMED_PART_SIZE = 100;

/** The records that the rows of another list name, however many; read in parts. */
export function useRecordsByIds(module: ModuleApiName, named: readonly RecordId[]) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const views = useViews(module);
  const viewId = views.data?.find((view) => view.isDefault)?.id;
  const ids = [...new Set(named)];
  const wanted = ids.length > 0;
  const records = useQuery({
    queryKey: [...listQueriesPrefix(orgSlug, module), "by-ids", viewId, ids],
    queryFn: async () => {
      const found: RecordData[] = [];
      for (let from = 0; from < ids.length; from += NAMED_PART_SIZE) {
        const filters = anyOfIds(ids.slice(from, from + NAMED_PART_SIZE));
        const query = { viewId: viewId ?? "", page: 1, perPage: NAMED_PART_SIZE, filters };
        found.push(...(await service.list(module, query)).records);
      }
      return found;
    },
    refetchOnMount: usePageRefetchOnMount(),
    placeholderData: (previous, query) => (query?.queryKey[1] === orgSlug ? previous : undefined),
    enabled: wanted && viewId !== undefined,
  });
  const byId = useMemo(
    () => new Map(records.data?.map((record) => [record.id, record])),
    [records.data],
  );
  return {
    byId,
    isLoading: wanted && (views.isLoading || records.isLoading),
    isError: wanted && (views.isError || records.isError),
  };
}

/** The contract caps a criteria value list at this many entries. */
const ACCOUNT_CHILD_LIMIT = 499;

/** References of an account's contacts or deals. */
export function useAccountChildren(module: "Contacts" | "Deals", accountId: string | null) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const readable = useModulePermission(module, "view");
  const enabled = accountId !== null && readable;
  const filters = { field: "Account_Name", comparator: "equal", value: accountId ?? "" } as const;
  const children = useQuery({
    queryKey: [
      ...apiKeys.list(orgSlug, module, { viewId: "default", page: 1, perPage: 100, filters }),
      "account-children",
    ],
    queryFn: async () => {
      const viewId = (await readDefaultViewId(service, module)) ?? "";
      const found: ModuleRecordReference[] = [];
      for (let page = 1; found.length < ACCOUNT_CHILD_LIMIT; page += 1) {
        const result = await service.list(module, { viewId, page, perPage: 100, filters });
        for (const { id, fields } of result.records) {
          const name = fields[module === "Deals" ? "Deal_Name" : "Full_Name"];
          found.push({ module, id, ...(typeof name === "string" ? { name } : {}) });
        }
        if (!result.moreRecords || !result.records.length) break;
      }
      return found.slice(0, ACCOUNT_CHILD_LIMIT);
    },
    enabled,
  });
  return {
    data: enabled ? children.data : NO_REFERENCES,
    isLoading: enabled && children.isPending,
    isError: enabled && children.isError,
  };
}
const NO_REFERENCES: readonly ModuleRecordReference[] = [];

export function useRecordCount(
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
  options?: { enabled?: boolean },
) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery({
    queryKey: apiKeys.count(orgSlug, module, query),
    queryFn: () => service.count(module, query),
    refetchOnMount: usePageRefetchOnMount(),
    ...options,
  });
}

export function useRecordSummary(
  module: ModuleApiName,
  query: SummaryQuery,
  options?: { enabled?: boolean },
) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery({
    queryKey: apiKeys.summarize(orgSlug, module, query),
    queryFn: () => service.summarize(module, query),
    enabled: options?.enabled ?? (Boolean(query.viewId) && Boolean(query.groupBy)),
  });
}

export function useRecord(module: ModuleApiName, id: RecordId) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery<RecordData>({
    queryKey: apiKeys.record(orgSlug, module, id),
    queryFn: () => service.get(module, id),
    refetchOnMount: usePageRefetchOnMount(),
    enabled: Boolean(id),
  });
}

function useAllUsers<T>(select: (users: readonly OrgMember[]) => T) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery<readonly OrgMember[], Error, T>({
    queryKey: apiKeys.users(orgSlug),
    queryFn: () => service.listUsers(),
    refetchOnMount: usePageRefetchOnMount(),
    select,
  });
}

const pickableUsers = (users: readonly OrgMember[]) => users.filter((user) => !user.inactive);
const userNamesById = (users: readonly OrgMember[]): Readonly<Record<string, string>> =>
  Object.fromEntries(users.map((user) => [user.userId, user.name]));
const NO_NAMES: Readonly<Record<string, string>> = {};

/** Members a picker may offer. To show a stored user id, use `useUserNames`. */
export function useUsers() {
  return useAllUsers(pickableUsers);
}

/** User id → name, including people who have left: the one resolver for showing people. */
export function useUserNames(): Readonly<Record<string, string>> {
  return useAllUsers(userNamesById).data ?? NO_NAMES;
}

function invalidatePicklistHistory(
  queryClient: ReturnType<typeof useQueryClient>,
  orgSlug: string,
  module: ModuleApiName,
) {
  const metadata = queryClient.getQueryData<ModuleMetadata>(apiKeys.module(orgSlug, module));
  for (const history of metadata?.picklistHistoryLists ?? []) {
    if (history.module === "DealHistory") continue;
    void queryClient.invalidateQueries({ queryKey: listQueriesPrefix(orgSlug, history.module) });
    void queryClient.invalidateQueries({ queryKey: countQueriesPrefix(orgSlug, history.module) });
  }
}

export function invalidateModuleLists(
  queryClient: ReturnType<typeof useQueryClient>,
  orgSlug: string,
  module: ModuleApiName,
  recordId?: RecordId,
) {
  void queryClient.invalidateQueries({ queryKey: apiKeys.timelines(orgSlug) });
  invalidateModuleListQueries(queryClient, orgSlug, module);
  if (recordId)
    void queryClient.invalidateQueries({ queryKey: apiKeys.record(orgSlug, module, recordId) });
}

function invalidateModuleListQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  orgSlug: string,
  module: ModuleApiName,
) {
  void queryClient.invalidateQueries({ queryKey: listQueriesPrefix(orgSlug, module) });
  void queryClient.invalidateQueries({ queryKey: countQueriesPrefix(orgSlug, module) });
  void queryClient.invalidateQueries({ queryKey: summarizeQueriesPrefix(orgSlug, module) });
  invalidatePicklistHistory(queryClient, orgSlug, module);
}

/** Re-requests open list and count queries for a module; does not reload module metadata. */
export function useRefreshModuleListData(module: ModuleApiName) {
  const orgSlug = useOrgSlug();
  const queryClient = useQueryClient();
  return () => invalidateModuleLists(queryClient, orgSlug, module);
}

export function useCreateRecord(module: ModuleApiName, cloneFrom?: RecordId) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const queryClient = useQueryClient();
  return useMutation({
    // The server needs the source to copy links this user was shown as restricted, and to
    // accept the taxes of copied quote and invoice lines.
    mutationFn: (input: RecordInput) =>
      cloneFrom &&
      (input.Quoted_Items !== undefined ||
        input.Invoiced_Items !== undefined ||
        JSON.stringify(input).includes(`"${RESTRICTED_PREFIX}`))
        ? service.create(module, input, { cloneFrom })
        : service.create(module, input),
    onSuccess: (record) => invalidateModuleLists(queryClient, orgSlug, module, record.id),
  });
}

export function useUpdateRecord(module: ModuleApiName) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      input,
      seen,
      later,
    }: {
      id: RecordId;
      input: RecordInput;
      seen?: RecordInput;
      /** Fields that the later occurrences of the series get in the same write. */
      later?: readonly string[];
    }) => {
      if (later?.length) {
        const { saveWithLater } = await import("@/components/records/series/use-series");
        const metadata = await service.getModule(module);
        await saveWithLater(orgSlug, metadata, id, { input, seen: seen ?? {}, fields: later });
        return service.get(module, id);
      }
      return seen ? service.update(module, id, input, { seen }) : service.update(module, id, input);
    },
    onSuccess: async (record) => {
      await queryClient.cancelQueries({ queryKey: apiKeys.record(orgSlug, module, record.id) });
      queryClient.setQueryData(apiKeys.record(orgSlug, module, record.id), record);
      void queryClient.invalidateQueries({ queryKey: apiKeys.timelines(orgSlug) });
      void queryClient.invalidateQueries({ queryKey: listQueriesPrefix(orgSlug, module) });
      void queryClient.invalidateQueries({ queryKey: countQueriesPrefix(orgSlug, module) });
      invalidatePicklistHistory(queryClient, orgSlug, module);
    },
  });
}

export function useDeleteRecords(module: ModuleApiName) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: readonly RecordId[]) => service.delete(module, ids),
    onSuccess: (_result, ids) => refreshAfterRecordDeletion(queryClient, orgSlug, module, ids),
  });
}

export function refreshAfterRecordDeletion(
  queryClient: ReturnType<typeof useQueryClient>,
  orgSlug: string,
  module: ModuleApiName,
  ids: readonly RecordId[],
) {
  const timelines = apiKeys.timelines(orgSlug);
  const links = apiKeys.links(orgSlug);
  for (const id of ids) {
    for (const queryKey of [
      apiKeys.record(orgSlug, module, id),
      [...timelines, module, id],
      [...links, module, id],
    ]) {
      // The detail page can still be mounted. Let a later visit ask the server what happened.
      void queryClient.cancelQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey, refetchType: "none" });
      queryClient.removeQueries({ queryKey, type: "inactive" });
    }
  }
  const deleted = new Set(ids);
  for (const queryKey of [timelines, links]) {
    void queryClient.invalidateQueries({
      queryKey,
      predicate: ({ queryKey: [, , , ownerModule, ownerId] }) =>
        ownerModule !== module || typeof ownerId !== "string" || !deleted.has(ownerId),
    });
  }
  invalidateModuleListQueries(queryClient, orgSlug, module);
}

/** What deleting these records would take along; asked anew every time a confirmation opens. */
export function useDeletePreview(module: ModuleApiName, ids: readonly RecordId[]) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery({
    queryKey: apiKeys.deletePreview(orgSlug, module, ids),
    queryFn: async () => (await service.previewDelete?.(module, ids)) ?? null,
    enabled: ids.length > 0,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useMassUpdate(module: ModuleApiName) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, input }: { ids: readonly RecordId[]; input: RecordInput }) =>
      service.massUpdate(module, ids, input),
    onSuccess: (_result, { ids }) => {
      invalidateModuleLists(queryClient, orgSlug, module);
      for (const id of ids)
        void queryClient.invalidateQueries({ queryKey: apiKeys.record(orgSlug, module, id) });
    },
  });
}

export function useChangeOwner(module: ModuleApiName) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      ids,
      ownerId,
      removeTeam,
    }: {
      ids: readonly RecordId[];
      ownerId: string;
      removeTeam?: boolean;
    }) =>
      removeTeam
        ? service.changeOwner(module, ids, ownerId, { removeTeam })
        : service.changeOwner(module, ids, ownerId),
    onSuccess: (_result, { ids }) => {
      invalidateModuleLists(queryClient, orgSlug, module);
      for (const id of ids)
        void queryClient.invalidateQueries({ queryKey: apiKeys.record(orgSlug, module, id) });
    },
  });
}

export function useMergeRecords(module: ModuleApiName) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: MergeInput) => service.merge(module, input),
    onSuccess: (record, input) => {
      invalidateModuleLists(queryClient, orgSlug, module, record.id);
      void queryClient.invalidateQueries({ queryKey: duplicateGroupsPrefix(orgSlug, module) });
      for (const id of input.duplicateIds) {
        void queryClient.invalidateQueries({ queryKey: apiKeys.record(orgSlug, module, id) });
        queryClient.removeQueries({ queryKey: apiKeys.record(orgSlug, module, id) });
      }
      void queryClient.invalidateQueries({ queryKey: apiKeys.record(orgSlug, module, record.id) });
    },
  });
}

export function useConvertLead() {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ leadId, input }: { leadId: RecordId; input: ConvertLeadInput }) =>
      service.convertLead(leadId, input),
    onSuccess: (_result, { leadId }) => {
      invalidateModuleLists(queryClient, orgSlug, "Leads", leadId);
      // The lead's activities, notes and files move along with it.
      for (const module of [
        "Accounts",
        "Contacts",
        "Deals",
        "Tasks",
        "Events",
        "Calls",
        "Notes",
        "Attachments",
        "Campaigns",
      ] as const)
        invalidateModuleLists(queryClient, orgSlug, module);
    },
  });
}

/** Quote to sales order or invoice, sales order to invoice; resolves to the new record's id. */
export function useConvertDocument(source: ModuleApiName, id: RecordId) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (target: ConversionTarget) => {
      if (!service.convertDocument) throw new Error("Document conversion is not supported.");
      return service.convertDocument(source as ConvertibleModule, id, target);
    },
    onSuccess: (created, target) => {
      invalidateModuleLists(queryClient, orgSlug, source, id);
      invalidateModuleLists(queryClient, orgSlug, target, created);
      // A sales order raises the demand of its products.
      if (target === "Sales_Orders") invalidateModuleLists(queryClient, orgSlug, "Products");
      void queryClient.invalidateQueries({ queryKey: conversionKey(orgSlug, source, id) });
    },
  });
}

const conversionKey = (orgSlug: string, source: ModuleApiName, id: RecordId) =>
  ["conversion-targets", orgSlug, source, id] as const;

/** What the document may still be converted to; `undefined` while that is unknown. */
export function useConversionTargets(source: ModuleApiName, id: RecordId) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery({
    queryKey: conversionKey(orgSlug, source, id),
    queryFn: async () => (await service.conversionTargets?.(source as ConvertibleModule, id)) ?? [],
    enabled: source === "Quotes" || source === "Sales_Orders",
    staleTime: 0,
  }).data;
}

/** Duplicate groups of a module for one to three match fields. */
export function useDuplicateGroups(
  module: ModuleApiName,
  fields: readonly string[],
  options?: { enabled?: boolean },
) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery<readonly DuplicateGroup[]>({
    queryKey: apiKeys.duplicateGroups(orgSlug, module, fields),
    queryFn: () => service.findDuplicateGroups(module, fields),
    enabled: (options?.enabled ?? true) && fields.length > 0,
  });
}

/**
 * Runs the module-wide cleanup; the service keeps one running job per module and answers
 * with a conflict error while another one holds the lock.
 */
export function useDeduplicate(module: ModuleApiName) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const queryClient = useQueryClient();
  return useMutation<DeduplicateResult, Error, readonly string[]>({
    mutationFn: (fields) => service.deduplicate(module, fields),
    onSuccess: () => {
      invalidateModuleLists(queryClient, orgSlug, module);
      void queryClient.invalidateQueries({ queryKey: duplicateGroupsPrefix(orgSlug, module) });
    },
  });
}

export function useGlobalSearch(query: SearchQuery, enabled: boolean) {
  const service = useClientRecordService();
  const orgSlug = useOrgSlug();
  return useQuery({
    queryKey: [...apiKeys.root(orgSlug), "search", query],
    queryFn: () => service.search(query),
    enabled,
  });
}

export function useKanbanViews(module: ModuleApiName, options?: { enabled?: boolean }) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery<readonly KanbanView[]>({
    queryKey: apiKeys.kanbanViews(orgSlug, module),
    queryFn: () => service.listKanbanViews(module),
    enabled: options?.enabled ?? true,
  });
}

export function useKanbanView(module: ModuleApiName, id: string) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  return useQuery<KanbanView>({
    queryKey: apiKeys.kanbanView(orgSlug, module, id),
    queryFn: () => service.getKanbanView(module, id),
    enabled: Boolean(id),
  });
}

/** Creates a view when `id` is omitted, otherwise updates it; refreshes the view queries. */
export function useSaveKanbanView(module: ModuleApiName) {
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const queryClient = useQueryClient();
  return useMutation<KanbanView, Error, { id?: string; input: KanbanViewInput }>({
    mutationFn: ({ id, input }) =>
      id ? service.updateKanbanView(module, id, input) : service.createKanbanView(module, input),
    onSuccess: (view) => {
      void queryClient.invalidateQueries({ queryKey: apiKeys.kanbanViews(orgSlug, module) });
      void queryClient.invalidateQueries({
        queryKey: apiKeys.kanbanView(orgSlug, module, view.id),
      });
    },
  });
}

export function useTransferClient(): TransferClient {
  const orgSlug = useOrgSlug();
  return useMemo(() => createHttpTransferClient(orgSlug), [orgSlug]);
}

/** A job that another tab or person started changes without this page. */
const whileRunning = (query: { state: { data?: readonly { status: string }[] } }) =>
  query.state.data?.some(({ status }) => status === "running") ? 5_000 : false;

export function useImportHistory(options?: { enabled?: boolean }) {
  const orgSlug = useOrgSlug();
  const client = useTransferClient();
  return useQuery({
    queryKey: apiKeys.imports(orgSlug),
    queryFn: () => client.listImports(),
    refetchInterval: whileRunning,
    enabled: options?.enabled ?? true,
  });
}

export function useExportHistory(options?: { enabled?: boolean }) {
  const orgSlug = useOrgSlug();
  const client = useTransferClient();
  return useQuery({
    queryKey: apiKeys.exports(orgSlug),
    queryFn: () => client.listExports(),
    refetchInterval: whileRunning,
    enabled: options?.enabled ?? true,
  });
}
