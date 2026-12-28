// @vitest-environment jsdom
import type { KanbanView } from "@crm/core/records";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSelectedKanbanView } from "./kanban-selection";

const mockViews: KanbanView[] = [
  {
    id: "view-pipeline",
    name: "Pipeline Stage",
    categorizeBy: "Stage",
    aggregateBy: "Amount",
    headerStyle: "mono_color",
    fields: ["Deal_Name", "Stage"],
    sharedTo: "everyone",
    createdBy: { id: "u1", name: "Ada" },
    modifiedBy: { id: "u1", name: "Ada" },
  },
  {
    id: "view-closing",
    name: "Closing Deals",
    categorizeBy: "Stage",
    aggregateBy: null,
    headerStyle: "mono_color",
    fields: ["Deal_Name", "Closing_Date"],
    sharedTo: "only_me",
    createdBy: { id: "u1", name: "Ada" },
    modifiedBy: { id: "u2", name: "Bob" },
  },
];

let queryData: KanbanView[] | undefined = mockViews;

vi.mock("@/lib/api/client/hooks", () => ({
  useKanbanViews: vi.fn(() => ({ data: queryData })),
}));

describe("useSelectedKanbanView", () => {
  beforeEach(() => {
    queryData = mockViews;
  });

  afterEach(() => vi.unstubAllGlobals());

  it("shares a phone choice without replacing the wide one", () => {
    const media = new EventTarget();
    const layout = Object.assign(media, { matches: false });
    vi.stubGlobal("matchMedia", () => layout);
    const toolbar = renderHook(() => useSelectedKanbanView("Contacts"));
    const board = renderHook(() => useSelectedKanbanView("Contacts"));

    act(() => toolbar.result.current.select("view-closing"));
    layout.matches = true;
    act(() => toolbar.result.current.select("view-pipeline"));
    expect(board.result.current.view).toBe(mockViews[0]);

    layout.matches = false;
    act(() => media.dispatchEvent(new Event("change")));
    expect(board.result.current.view).toBe(mockViews[1]);
  });

  it("starts with the first view and shares a choice between its readers", () => {
    const toolbar = renderHook(() => useSelectedKanbanView("Deals"));
    const board = renderHook(() => useSelectedKanbanView("Deals"));
    expect(board.result.current.view).toBe(mockViews[0]);
    act(() => toolbar.result.current.select("view-closing"));
    expect(board.result.current.view).toBe(mockViews[1]);
  });

  it("remembers the choice of each module on its own", () => {
    const leads = renderHook(() => useSelectedKanbanView("Leads"));
    act(() => leads.result.current.select("view-closing"));
    leads.unmount();
    expect(renderHook(() => useSelectedKanbanView("Leads")).result.current.view?.id).toBe(
      "view-closing",
    );
    expect(renderHook(() => useSelectedKanbanView("Cases")).result.current.view?.id).toBe(
      "view-pipeline",
    );
  });

  it("falls back to the first view when the chosen one is gone", () => {
    const { result } = renderHook(() => useSelectedKanbanView("Accounts"));
    act(() => result.current.select("unknown-view-id"));
    expect(result.current.view).toBe(mockViews[0]);
  });

  it("tells views that have not arrived from a module without views", () => {
    queryData = undefined;
    expect(renderHook(() => useSelectedKanbanView("Tasks")).result.current.loaded).toBe(false);
    queryData = [];
    const { result } = renderHook(() => useSelectedKanbanView("Tasks"));
    expect(result.current).toMatchObject({ views: [], view: undefined, loaded: true });
  });
});
