import { NotFoundError } from "@crm/core/errors";
import type { ListQuery, RecordData } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClientRecordService } from "./client-record-service";
import {
  useAllRecordPages,
  useChangeOwner,
  useCreateRecord,
  useDeleteRecords,
  useHomeCurrency,
  useKanbanView,
  useKanbanViews,
  useListSettings,
  useMassUpdate,
  useModule,
  useRecord,
  useRecordCount,
  useRecordList,
  useRecordSummary,
  useRefreshModuleListData,
  useSaveKanbanView,
  useUpdateRecord,
  useUsers,
  useViews,
} from "./hooks";
import type { ClientRecordService } from "./http-record-service";
import { ApiProvider } from "./provider";
import { apiKeys } from "./query-keys";

const ctx = {
  orgId: "hooks-org",
  orgSlug: "hooks-org",
  orgName: "Hooks Org",
  userId: "hooks-user",
  role: "admin" as const,
};

function createService(): ClientRecordService {
  return createClientRecordService(createFixtureRecordService(ctx), {
    listUsers: async () => [
      { userId: ctx.userId, name: "Hooks User", email: "hooks@example.test" },
    ],
  });
}

function wrapper(service: ClientRecordService) {
  return function Provider({ children }: { children: ReactNode }) {
    return (
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        {children}
      </ApiProvider>
    );
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("record hooks", () => {
  it("asks for the view list once when a second screen part mounts after the answer", async () => {
    const service = createService();
    const summaries = vi.spyOn(service, "listViewSummaries");
    const { result, rerender } = renderHook(
      ({ inner }: { inner: boolean }) => {
        const outer = useViews("Leads");
        // The list screen mounts its loaded part, which reads the views again, once they arrive.
        const second = useViews("Leads", { enabled: inner });
        return { outer, second };
      },
      { wrapper: wrapper(service), initialProps: { inner: false } },
    );
    await waitFor(() => expect(result.current.outer.isSuccess).toBe(true));
    rerender({ inner: true });
    await waitFor(() => expect(result.current.second.isSuccess).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(summaries).toHaveBeenCalledTimes(1);
  });

  it("keeps a list setting while an older answer is on its way, and asks again after", async () => {
    const service = createService();
    const stored: { wrapText?: boolean } = {};
    const list = service.listViewSummaries;
    let answer = () => {};
    let slow = false;
    const summaries = vi.spyOn(service, "listViewSummaries").mockImplementation(async (module) => {
      const settings = { ...stored };
      if (slow) await new Promise<void>((resolve) => (answer = resolve));
      return (await list(module)).map((view) => ({ ...view, settings }));
    });
    service.changeViewState = async (_module, _viewId, { settings }) => {
      slow = false;
      Object.assign(stored, settings);
    };
    const { result } = renderHook(
      () => ({
        views: useViews("Leads"),
        list: useListSettings("Leads", "all-leads"),
        client: useQueryClient(),
      }),
      { wrapper: wrapper(service) },
    );
    await waitFor(() => expect(result.current.views.isSuccess).toBe(true));
    slow = true;
    act(() => void result.current.client.invalidateQueries());
    await waitFor(() => expect(summaries).toHaveBeenCalledTimes(2));
    act(() => result.current.list.change.ofView({ wrapText: false }));
    await waitFor(() => expect(result.current.list.settings.wrapText).toBe(false));
    await act(async () => answer());
    expect(result.current.list.settings.wrapText).toBe(false);
    await waitFor(() => expect(summaries).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(result.current.views.isFetching).toBe(false));
    expect(result.current.list.settings.wrapText).toBe(false);
  });

  it("gives a view that is not listed only what holds for the module", async () => {
    const service = createService();
    const list = service.listViewSummaries;
    vi.spyOn(service, "listViewSummaries").mockImplementation(async (module) =>
      (await list(module)).map((view) => ({
        ...view,
        settings: { perPage: 50, columns: ["Email"], widths: { Email: 200 } },
      })),
    );
    const { result } = renderHook(() => useListSettings("Leads", "gone"), {
      wrapper: wrapper(service),
    });
    await waitFor(() => expect(result.current.settings).toEqual({ perPage: 50 }));
  });

  it("loads and refreshes every page of an all-pages list", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const query = { viewId: view.id, perPage: 100 };
    const seed = await service.list("Leads", { ...query, page: 1 });
    let version = 1;
    const listSpy = vi.spyOn(service, "list").mockImplementation(async (_module, request) => ({
      ...seed,
      page: request.page,
      records: Array.from(
        { length: request.page === 1 ? 100 : 1 },
        (_, index) => ({ id: `${version}-${request.page}-${index}`, fields: {} }) as RecordData,
      ),
      moreRecords: request.page === 1,
    }));
    vi.spyOn(service, "count").mockResolvedValue(101);
    const { result } = renderHook(
      () => ({
        list: useAllRecordPages("Leads", query),
        refresh: useRefreshModuleListData("Leads"),
      }),
      { wrapper: wrapper(service) },
    );
    await waitFor(() => expect(result.current.list.data).toHaveLength(101));
    expect(listSpy.mock.calls.map(([, request]) => request.page)).toEqual([1, 1, 2]);
    version = 2;
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.list.data?.[0]?.id).toBe("2-1-0"));
    expect(result.current.list.data?.[100]?.id).toBe("2-2-0");
    expect(listSpy.mock.calls.map(([, request]) => request.page)).toEqual([1, 1, 2, 1, 1, 2]);
  });

  it("returns the home currency", async () => {
    const service = createService();
    const { result } = renderHook(() => useHomeCurrency(), { wrapper: wrapper(service) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(await service.getHomeCurrency());
  });
  it("leaves home currency data undefined on an error", async () => {
    const service = createService();
    vi.spyOn(service, "getHomeCurrency").mockRejectedValue(new NotFoundError());
    const { result } = renderHook(() => useHomeCurrency(), { wrapper: wrapper(service) });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });
  it("keeps the previous list page while the next page loads", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const base: ListQuery = { viewId: view.id, page: 1, perPage: 10 };
    const realList = service.list.bind(service);
    vi.spyOn(service, "list").mockImplementation(async (module, query) => {
      if (query.page === 2) await new Promise((resolve) => setTimeout(resolve, 60));
      return realList(module, query);
    });
    const { result, rerender } = renderHook(({ query }) => useRecordList("Leads", query), {
      wrapper: wrapper(service),
      initialProps: { query: { ...base, page: 1 } },
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const firstIds = result.current.data?.records.map((row) => row.id);
    rerender({ query: { ...base, page: 2 } });
    expect(result.current.isFetching).toBe(true);
    expect(result.current.data?.records.map((row) => row.id)).toEqual(firstIds);
    await waitFor(() => expect(result.current.data?.page).toBe(2));
  });

  it("refetches list and count after a create mutation", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const query: ListQuery = { viewId: view.id, page: 1, perPage: 10 };
    const listSpy = vi.spyOn(service, "list");
    const countSpy = vi.spyOn(service, "count");
    const viewId = view.id;
    function useHarness() {
      const list = useRecordList("Leads", query);
      const count = useRecordCount("Leads", { viewId });
      const create = useCreateRecord("Leads");
      return { list, count, create };
    }
    const { result } = renderHook(() => useHarness(), { wrapper: wrapper(service) });
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.count.isSuccess).toBe(true));
    const listCallsBefore = listSpy.mock.calls.length;
    const countCallsBefore = countSpy.mock.calls.length;
    await result.current.create.mutateAsync({
      Last_Name: "Hook Lead",
      Company: "Hook Co",
    });
    await waitFor(() => expect(listSpy.mock.calls.length).toBeGreaterThan(listCallsBefore));
    await waitFor(() => expect(countSpy.mock.calls.length).toBeGreaterThan(countCallsBefore));
  });

  it("refresh re-requests the open list and count without reloading metadata", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const viewId = view.id;
    const query: ListQuery = { viewId, page: 1, perPage: 10 };
    const listSpy = vi.spyOn(service, "list");
    const countSpy = vi.spyOn(service, "count");
    const moduleSpy = vi.spyOn(service, "getModule");
    const summariesSpy = vi.spyOn(service, "listViewSummaries");
    const usersSpy = vi.spyOn(service, "listUsers");
    function useHarness() {
      return {
        list: useRecordList("Leads", query),
        count: useRecordCount("Leads", { viewId }),
        module: useModule("Leads"),
        viewSummaries: useViews("Leads"),
        users: useUsers(),
        refresh: useRefreshModuleListData("Leads"),
      };
    }
    const { result } = renderHook(() => useHarness(), { wrapper: wrapper(service) });
    await waitFor(() =>
      expect(
        result.current.list.isSuccess &&
          result.current.count.isSuccess &&
          result.current.module.isSuccess &&
          result.current.viewSummaries.isSuccess &&
          result.current.users.isSuccess,
      ).toBe(true),
    );
    listSpy.mockClear();
    countSpy.mockClear();
    moduleSpy.mockClear();
    summariesSpy.mockClear();
    usersSpy.mockClear();
    act(() => result.current.refresh());
    await waitFor(() => {
      expect(listSpy).toHaveBeenCalledTimes(1);
      expect(countSpy).toHaveBeenCalledTimes(1);
    });
    expect(moduleSpy).not.toHaveBeenCalled();
    expect(summariesSpy).not.toHaveBeenCalled();
    expect(usersSpy).not.toHaveBeenCalled();
  });

  it.each(["massUpdate", "changeOwner"] as const)(
    "invalidates lists, counts and each selected record after %s",
    async (action) => {
      const service = createService();
      const records = await Promise.all(
        ["First", "Second"].map((Last_Name) =>
          service.create("Leads", { Last_Name, Company: "Hook Batch" }),
        ),
      );
      const ids = records.map((row) => row.id);
      const query = { viewId: "all-leads", page: 1, perPage: 10 };
      const list = vi.spyOn(service, "list");
      const count = vi.spyOn(service, "count");
      const get = vi.spyOn(service, "get");
      const { result } = renderHook(
        () => ({
          list: useRecordList("Leads", query),
          count: useRecordCount("Leads", query),
          first: useRecord("Leads", ids[0] as string),
          second: useRecord("Leads", ids[1] as string),
          mass: useMassUpdate("Leads"),
          owner: useChangeOwner("Leads"),
        }),
        { wrapper: wrapper(service) },
      );
      await waitFor(() =>
        expect(
          result.current.first.isSuccess &&
            result.current.second.isSuccess &&
            result.current.list.isSuccess &&
            result.current.count.isSuccess,
        ).toBe(true),
      );
      list.mockClear();
      count.mockClear();
      get.mockClear();
      if (action === "massUpdate")
        await result.current.mass.mutateAsync({ ids, input: { Company: "Hook Changed" } });
      else await result.current.owner.mutateAsync({ ids, ownerId: ctx.userId });
      await waitFor(() => {
        expect(list).toHaveBeenCalled();
        expect(count).toHaveBeenCalled();
        for (const id of ids) expect(get).toHaveBeenCalledWith("Leads", id);
      });
      if (action === "massUpdate")
        await waitFor(() => expect(result.current.first.data?.fields.Company).toBe("Hook Changed"));
    },
  );

  it("refreshes lists, counts, totals and surviving related lists without reading deleted records", async () => {
    const service = createService();
    const deleted = await service.create("Leads", { Last_Name: "To remove", Company: "Sample" });
    const second = await service.create("Leads", { Last_Name: "Also remove", Company: "Sample" });
    const query = { viewId: "all-leads", page: 1, perPage: 10 };
    const get = vi.spyOn(service, "get");
    const readChild = vi.fn(async () => []);
    const readSurvivingLinks = vi.fn(async () => []);
    const { result, rerender } = renderHook(
      ({ detailOpen }) => {
        const list = useRecordList("Leads", query);
        const count = useRecordCount("Leads", { viewId: query.viewId });
        const summary = useRecordSummary("Leads", { viewId: query.viewId, groupBy: "Lead_Status" });
        const record = useRecord("Leads", detailOpen ? deleted.id : "");
        const secondRecord = useRecord("Leads", detailOpen ? second.id : "");
        const child = useQuery({
          queryKey: [...apiKeys.record(ctx.orgSlug, "Leads", deleted.id), "child"],
          queryFn: readChild,
          enabled: detailOpen,
        });
        const related = useQuery({
          queryKey: [...apiKeys.links(ctx.orgSlug), "Campaigns", "campaign", "Leads"],
          queryFn: readSurvivingLinks,
        });
        const remove = useDeleteRecords("Leads");
        return { list, count, summary, record, secondRecord, child, related, remove };
      },
      { wrapper: wrapper(service), initialProps: { detailOpen: true } },
    );
    await waitFor(() => {
      const { list, count, summary, record, secondRecord, child, related } = result.current;
      expect(
        [list, count, summary, record, secondRecord, child, related].every((q) => q.isSuccess),
      ).toBe(true);
    });
    const countBefore = result.current.count.data ?? 0;
    const summaryBefore = result.current.summary.data;
    await act(() => result.current.remove.mutateAsync([deleted.id, second.id]));
    await waitFor(() => {
      expect(result.current.count.data).toBe(countBefore - 2);
      expect(result.current.list.data?.records.some(({ id }) => id === deleted.id)).toBe(false);
      expect(result.current.summary.data).not.toEqual(summaryBefore);
      expect(readSurvivingLinks).toHaveBeenCalledTimes(2);
    });
    expect(get.mock.calls).toEqual([
      ["Leads", deleted.id],
      ["Leads", second.id],
    ]);
    expect(readChild).toHaveBeenCalledTimes(1);

    rerender({ detailOpen: false });
    rerender({ detailOpen: true });
    await waitFor(() => {
      expect(result.current.record.error).toBeInstanceOf(NotFoundError);
      expect(result.current.secondRecord.error).toBeInstanceOf(NotFoundError);
    });
  });

  it("surfaces NotFoundError on the record query", async () => {
    const service = createService();
    const { result } = renderHook(() => useRecord("Leads", "missing-record-id"), {
      wrapper: wrapper(service),
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(NotFoundError);
  });

  it("writes the update response to the record cache and ignores a stale in-flight read", async () => {
    const service = createService();
    const created = await service.create("Leads", {
      Last_Name: "Cache Lead",
      Company: "Cache Co",
      Lead_Status: "Attempted to Contact",
    });
    const recordKey = apiKeys.record(ctx.orgSlug, "Leads", created.id);
    const pendingGet: { release: (() => void) | null } = { release: null };
    let blockNextGet = false;
    let staleGetFinished = false;
    const getRecord = service.get.bind(service);
    const getSpy = vi.spyOn(service, "get").mockImplementation(async (module, id) => {
      const data = await getRecord(module, id);
      if (blockNextGet) {
        blockNextGet = false;
        await new Promise<void>((resolve) => {
          pendingGet.release = () => {
            staleGetFinished = true;
            resolve();
          };
        });
        return { ...data, fields: { ...data.fields, Lead_Status: "Attempted to Contact" } };
      }
      return data;
    });

    function useHarness() {
      const queryClient = useQueryClient();
      const record = useRecord("Leads", created.id);
      const update = useUpdateRecord("Leads");
      return { queryClient, record, update };
    }

    const { result } = renderHook(() => useHarness(), { wrapper: wrapper(service) });
    await waitFor(() => expect(result.current.record.isSuccess).toBe(true));
    const getCallsAfterLoad = getSpy.mock.calls.length;

    blockNextGet = true;
    void result.current.queryClient.refetchQueries({ queryKey: recordKey });
    await waitFor(() => expect(pendingGet.release).not.toBeNull());

    const updated = await result.current.update.mutateAsync({
      id: created.id,
      input: { Lead_Status: "Contacted" },
    });
    expect(result.current.queryClient.getQueryData(recordKey)).toEqual(updated);
    expect(getSpy.mock.calls.length).toBe(getCallsAfterLoad + 1);

    pendingGet.release?.();
    await waitFor(() => expect(staleGetFinished).toBe(true));
    expect(result.current.queryClient.getQueryData(recordKey)).toEqual(updated);
    expect(updated.fields.Lead_Status).toBe("Contacted");
  });

  it("invalidates list and count but not the record query after update", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const viewId = view.id;
    const query: ListQuery = { viewId, page: 1, perPage: 10 };
    const created = await service.create("Leads", {
      Last_Name: "Invalidate Lead",
      Company: "Invalidate Co",
    });
    const listSpy = vi.spyOn(service, "list");
    const countSpy = vi.spyOn(service, "count");
    const getSpy = vi.spyOn(service, "get");

    function useHarness() {
      const list = useRecordList("Leads", query);
      const count = useRecordCount("Leads", { viewId });
      const record = useRecord("Leads", created.id);
      const update = useUpdateRecord("Leads");
      return { list, count, record, update };
    }

    const { result } = renderHook(() => useHarness(), { wrapper: wrapper(service) });
    await waitFor(() =>
      expect(
        result.current.list.isSuccess &&
          result.current.count.isSuccess &&
          result.current.record.isSuccess,
      ).toBe(true),
    );
    const listCallsBefore = listSpy.mock.calls.length;
    const countCallsBefore = countSpy.mock.calls.length;
    const getCallsBefore = getSpy.mock.calls.length;

    await result.current.update.mutateAsync({
      id: created.id,
      input: { Company: "Invalidate Changed" },
    });

    await waitFor(() => expect(listSpy.mock.calls.length).toBeGreaterThan(listCallsBefore));
    await waitFor(() => expect(countSpy.mock.calls.length).toBeGreaterThan(countCallsBefore));
    expect(getSpy.mock.calls.length).toBe(getCallsBefore);
    expect(result.current.record.data?.fields.Company).toBe("Invalidate Changed");
  });
});

describe("kanban view hooks", () => {
  it("lists, reads, creates and updates views and refreshes the queries", async () => {
    const service = createService();
    const { result } = renderHook(
      () => ({
        list: useKanbanViews("Deals"),
        save: useSaveKanbanView("Deals"),
      }),
      { wrapper: wrapper(service) },
    );
    await waitFor(() => expect(result.current.list.data).toHaveLength(1));
    const seed = result.current.list.data?.[0];
    if (!seed) throw new Error("Missing seed view");
    const { id: _id, ...input } = seed;
    let created: { id: string } | undefined;
    await act(async () => {
      created = await result.current.save.mutateAsync({ input: { ...input, name: "Mine" } });
    });
    await waitFor(() => expect(result.current.list.data).toHaveLength(2));
    await act(async () => {
      await result.current.save.mutateAsync({
        id: created?.id,
        input: { ...input, name: "Mine v2" },
      });
    });
    await waitFor(() =>
      expect(result.current.list.data?.map((view) => view.name)).toContain("Mine v2"),
    );
  });

  it("reads one view and stays idle without an id", async () => {
    const service = createService();
    const seed = (await service.listKanbanViews("Deals"))[0];
    const one = renderHook(() => useKanbanView("Deals", seed?.id ?? ""), {
      wrapper: wrapper(service),
    });
    await waitFor(() => expect(one.result.current.data?.name).toBe("STAGEVIEW"));
    const idle = renderHook(() => useKanbanView("Deals", ""), { wrapper: wrapper(service) });
    expect(idle.result.current.fetchStatus).toBe("idle");
  });
});
