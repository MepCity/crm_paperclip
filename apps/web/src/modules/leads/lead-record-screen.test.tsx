import {
  createFixtureRecordHistoryService,
  createFixtureRecordService,
} from "@crm/core/records/fixture";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import type { ClientRecordService } from "@/lib/api/client/http-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { recordListContextKey, writeRecordListContext } from "@/lib/records/record-list-context";
import { type LeadRecordPaths, LeadRecordScreen } from "./lead-record-screen";

const navigation = vi.hoisted(() => ({
  push: vi.fn(),
}));

vi.mock("@/app/crm/[orgSlug]/tags/actions", () => ({
  readRecordTagsAction: vi.fn(async () => ({ status: "success", tags: [], catalogue: [] })),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => null,
  useRouter: () => navigation,
}));

const ctx = {
  orgId: "lead-screen-org",
  orgSlug: "lead-screen-org",
  orgName: "Lead Screen Org",
  userId: "lead-screen-user",
  role: "admin" as const,
};

const paths: LeadRecordPaths = {
  defaultList: (orgSlug, module) => `/crm/${orgSlug}/tab/${module}/list`,
  record: (orgSlug, module, recordId) => `/crm/${orgSlug}/tab/${module}/${recordId}`,
  edit: (orgSlug, module, recordId) => `/crm/${orgSlug}/tab/${module}/${recordId}/edit`,
  clone: (orgSlug, module, recordId) => `/crm/${orgSlug}/tab/${module}/${recordId}/clone`,
  merge: (orgSlug, module, recordId) => `/crm/${orgSlug}/tab/${module}/${recordId}/merge`,
};

function createService(): ClientRecordService {
  return createClientRecordService(createFixtureRecordService(ctx), {
    listUsers: async () => [
      { userId: ctx.userId, name: "Screen User", email: "screen@example.test" },
    ],
  });
}

function expectLeadStatusOnRibbonStep(label: string) {
  const ribbon = screen.getByRole("region", { name: "Lead status" });
  const currentStage = ribbon.querySelector("[aria-current='step']");
  expect(currentStage?.textContent).toContain(label);
}

function expectLeadStatusOnBusinessCard(label: string) {
  const row = screen
    .getByLabelText("Business card")
    .querySelector('[data-detail-field="Lead_Status"] .detail-field-value-wrap');
  expect(row?.textContent).toBe(label);
}

function expectLeadStatusOnDetailsCard(label: string) {
  const row = screen
    .getByLabelText("Details card")
    .querySelector('[data-detail-field="Lead_Status"] .detail-field-value-wrap');
  expect(row?.textContent).toBe(label);
}

function expectLeadStatusEverywhere(label: string) {
  expectLeadStatusOnRibbonStep(label);
  expectLeadStatusOnBusinessCard(label);
  expectLeadStatusOnDetailsCard(label);
}

function renderScreen(
  service: ClientRecordService,
  recordId: string,
  language: "en" | "tr" = "en",
) {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <LanguageProvider language={language}>
        <ApiProvider orgSlug={ctx.orgSlug} service={service}>
          {children}
        </ApiProvider>
      </LanguageProvider>
    );
  }
  return render(
    <div>
      <LeadRecordScreen
        orgSlug={ctx.orgSlug}
        recordId={recordId}
        paths={paths}
        now={new Date("2026-06-01T12:00:00Z")}
      />
    </div>,
    { wrapper: Wrapper },
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  navigation.push.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("LeadRecordScreen", () => {
  it("links back to the referring list when it opened before list context was stored", async () => {
    const service = createService();
    const { records } = await service.list("Leads", { viewId: "all-leads", page: 2, perPage: 10 });
    const record = records[0];
    if (!record) throw new Error("Expected a record on page two.");
    const listPath = paths.defaultList(ctx.orgSlug, "Leads");
    vi.spyOn(document, "referrer", "get").mockReturnValue(
      `${window.location.origin}${listPath}?per_page=10&page=2`,
    );
    renderScreen(service, record.id);
    const back = await screen.findByRole("link", { name: "Back" });
    expect(back.getAttribute("href")).toBe(`${listPath}?page=2&per_page=10`);
  });

  it("renders header, business card, and detail rows", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const record = page.records[1];
    const previous = page.records[0];
    const next = page.records[2];
    if (!record || !previous || !next) throw new Error("Expected three list rows.");
    writeRecordListContext(ctx.orgSlug, {
      module: "Leads",
      viewId: view.id,
      listHref: paths.defaultList(ctx.orgSlug, "Leads"),
      page: 1,
      perPage: 30,
      recordIds: page.records.map((row) => row.id),
    });
    renderScreen(service, record.id);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeTruthy());
    expect(screen.getByRole("link", { name: "Edit" }).getAttribute("href")).toBe(
      paths.edit(ctx.orgSlug, "Leads", record.id),
    );
    expect(screen.getByRole("link", { name: "Back" }).getAttribute("href")).toBe(
      paths.defaultList(ctx.orgSlug, "Leads"),
    );
    expect(screen.getByRole("link", { name: "Previous Record" }).getAttribute("href")).toBe(
      paths.record(ctx.orgSlug, "Leads", previous.id),
    );
    expect(screen.getByRole("link", { name: "Next Record" }).getAttribute("href")).toBe(
      paths.record(ctx.orgSlug, "Leads", next.id),
    );
    expect(screen.getByLabelText("Business card")).toBeTruthy();
    expect(screen.getByText("Lead Name")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("places Last Update in the tab row and keeps Send Email primary", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const record = page.records[0];
    if (!record) throw new Error("Expected list rows.");
    renderScreen(service, record.id);
    await waitFor(() => expect(screen.getByRole("region", { name: "Lead status" })).toBeTruthy());
    const label = screen.getByText(/^Last Update : /);
    expect(label.classList.contains("detail-last-update--tab-row")).toBe(true);
    const commands = screen
      .getByRole("button", { name: "Send Email" })
      .closest("[data-record-commands]");
    expect(commands?.firstElementChild?.textContent).toBe("Send Email");
    expect(screen.getByRole("link", { name: "Convert" }).className).toContain("secondary");
  });

  it("shows linked open and closed tasks in the activities cards", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const record = page.records[0];
    if (!record) throw new Error("Expected list rows.");
    const who = { module: "Leads", id: record.id };
    const taskViews = await service.listViews("Tasks");
    const taskView = taskViews.find((item) => item.isDefault);
    if (!taskView) throw new Error("Missing default Tasks view.");
    const tasks = await service.list("Tasks", { viewId: taskView.id, page: 1, perPage: 30 });
    const [first, second] = tasks.records;
    if (!first || !second) throw new Error("Expected seeded tasks.");
    await service.update("Tasks", first.id, {
      Subject: "Call back",
      Status: "Not Started",
      Who_Id: who,
    });
    await service.update("Tasks", second.id, {
      Subject: "Sent brochure",
      Status: "Completed",
      Who_Id: who,
    });
    renderScreen(service, record.id);
    const open = await screen.findByRole("region", { name: "Open Tasks (1)" });
    expect(within(open).getByText("Call back")).toBeTruthy();
    const closed = await screen.findByRole("region", { name: "Closed Tasks (1)" });
    expect(within(closed).getByText("Sent brochure")).toBeTruthy();
    expect(screen.getAllByRole("region", { name: /^Open Meetings \(0\)$/ }).length).toBe(1);
  });

  it("shows linked open and closed calls in the activities cards", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const record = page.records[0];
    if (!record) throw new Error("Expected list rows.");
    const who = { module: "Leads", id: record.id };
    const callViews = await service.listViews("Calls");
    const callView = callViews.find((item) => item.isDefault);
    if (!callView) throw new Error("Missing default Calls view.");
    const calls = await service.list("Calls", { viewId: callView.id, page: 1, perPage: 30 });
    const [first, second] = calls.records;
    if (!first || !second) throw new Error("Expected seeded calls.");
    await service.update("Calls", first.id, {
      Subject: "Introductory call",
      Call_Type: "Outbound",
      Call_Start_Time: "2026-07-01T12:00:00.000Z",
      Outgoing_Call_Status: "Scheduled",
      Who_Id: who,
    });
    await service.update("Calls", second.id, {
      Subject: "Follow-up discussion",
      Call_Type: "Outbound",
      Call_Start_Time: "2026-05-01T12:00:00.000Z",
      Call_Duration: "05:00",
      Outgoing_Call_Status: "Completed",
      Who_Id: who,
    });
    renderScreen(service, record.id);
    const open = await screen.findByRole("region", { name: "Open Calls (1)" });
    expect(within(open).getByText("Introductory call")).toBeTruthy();
    const closed = await screen.findByRole("region", { name: "Closed Calls (1)" });
    expect(within(closed).getByText("Follow-up discussion")).toBeTruthy();
  });

  it("does not fetch view summaries when list context is present", async () => {
    const service = createService();
    const listViewSummaries = vi.spyOn(service, "listViewSummaries");
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const record = page.records[0];
    if (!record) throw new Error("Expected list rows.");
    writeRecordListContext(ctx.orgSlug, {
      module: "Leads",
      viewId: view.id,
      listHref: paths.defaultList(ctx.orgSlug, "Leads"),
      page: 1,
      perPage: 30,
      recordIds: page.records.map((row) => row.id),
    });
    listViewSummaries.mockClear();
    renderScreen(service, record.id);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeTruthy());
    expect(listViewSummaries).not.toHaveBeenCalledWith("Leads");
  });

  it("shows the status ribbon and updates Lead_Status from the stage menu", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const record = page.records[3];
    if (!record) throw new Error("Expected seeded lead.");
    const updateSpy = vi.spyOn(service, "update");
    renderScreen(service, record.id);
    await waitFor(() => expect(screen.getByRole("region", { name: "Lead status" })).toBeTruthy());
    const current = record.fields.Lead_Status;
    if (typeof current !== "string") throw new Error("Expected string status.");
    expect(screen.getAllByText(current).length).toBeGreaterThan(0);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Choose lead status" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Contacted" }));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenCalledWith(
        "Leads",
        record.id,
        { Lead_Status: "Contacted" },
        { seen: { Lead_Status: record.fields.Lead_Status ?? null } },
      ),
    );
    expect(screen.getAllByText("Contacted").length).toBeGreaterThan(0);
    updateSpy.mockClear();
    await user.click(screen.getByRole("button", { name: "Choose lead status" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Contacted" }));
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("navigates to clone from More Options", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const record = page.records[0];
    if (!record) throw new Error("Expected a list row.");
    const user = userEvent.setup();
    renderScreen(service, record.id);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "More Options" }));
    await user.click(screen.getByRole("menuitem", { name: "Clone" }));
    expect(navigation.push).toHaveBeenCalledWith(paths.clone(ctx.orgSlug, "Leads", record.id));
  });

  it("shows the new Lead_Status on ribbon, business card, and details without refetching the record", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const record = page.records[3];
    if (!record) throw new Error("Expected seeded lead.");
    const current = record.fields.Lead_Status;
    if (typeof current !== "string") throw new Error("Expected string status.");
    const nextStatus = current === "Contacted" ? "Pre-Qualified" : "Contacted";
    const getSpy = vi.spyOn(service, "get");
    renderScreen(service, record.id);
    await waitFor(() => expect(screen.getByRole("region", { name: "Lead status" })).toBeTruthy());
    const getCallsAfterLoad = getSpy.mock.calls.length;
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Choose lead status" }));
    await user.click(screen.getByRole("menuitemradio", { name: nextStatus }));
    await waitFor(() => expectLeadStatusEverywhere(nextStatus));
    expect(getSpy.mock.calls.length).toBe(getCallsAfterLoad);
  });

  it("ends on the latest Lead_Status after A then B then A without extra record reads", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const record = page.records[3];
    if (!record) throw new Error("Expected seeded lead.");
    const originalStatus = record.fields.Lead_Status;
    if (typeof originalStatus !== "string") throw new Error("Expected string status.");
    const interimStatus = originalStatus === "Contacted" ? "Pre-Qualified" : "Contacted";
    const updateSpy = vi.spyOn(service, "update");
    const getSpy = vi.spyOn(service, "get");
    renderScreen(service, record.id);
    await waitFor(() => expect(screen.getByRole("region", { name: "Lead status" })).toBeTruthy());
    const getCallsAfterLoad = getSpy.mock.calls.length;
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Choose lead status" }));
    await user.click(screen.getByRole("menuitemradio", { name: interimStatus }));
    await waitFor(() => expectLeadStatusEverywhere(interimStatus));
    await user.click(screen.getByRole("button", { name: "Choose lead status" }));
    await user.click(screen.getByRole("menuitemradio", { name: originalStatus }));
    await waitFor(() => expectLeadStatusEverywhere(originalStatus));
    expect(updateSpy).toHaveBeenCalledTimes(2);
    expect(getSpy.mock.calls.length).toBe(getCallsAfterLoad);
  });

  it("reverts the ribbon and shows an error when the update fails", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const record = page.records[4];
    if (!record) throw new Error("Expected seeded lead.");
    const current = record.fields.Lead_Status;
    if (typeof current !== "string") throw new Error("Expected string status.");
    vi.spyOn(service, "update").mockRejectedValueOnce(new Error("Server error"));
    renderScreen(service, record.id);
    await waitFor(() => expect(screen.getByRole("region", { name: "Lead status" })).toBeTruthy());
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Choose lead status" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Pre-Qualified" }));
    await waitFor(() =>
      expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toContain(
        "Unable to update lead status.",
      ),
    );
    expect(screen.getAllByText(current).length).toBeGreaterThan(0);
  });

  it("deletes the record from More Options and returns to the list context href", async () => {
    const deleteCtx = {
      ...ctx,
      orgId: "lead-screen-delete-org",
      orgSlug: "lead-screen-delete-org",
    };
    const deletePaths: LeadRecordPaths = {
      defaultList: (orgSlug, module) => `/crm/${orgSlug}/tab/${module}/list`,
      record: (orgSlug, module, recordId) => `/crm/${orgSlug}/tab/${module}/${recordId}`,
      edit: (orgSlug, module, recordId) => `/crm/${orgSlug}/tab/${module}/${recordId}/edit`,
      clone: (orgSlug, module, recordId) => `/crm/${orgSlug}/tab/${module}/${recordId}/clone`,
      merge: (orgSlug, module, recordId) => `/crm/${orgSlug}/tab/${module}/${recordId}/merge`,
    };
    const records = createFixtureRecordService(deleteCtx);
    const service = createClientRecordService(records, {
      listUsers: async () => [
        { userId: deleteCtx.userId, name: "Screen User", email: "screen@example.test" },
      ],
    });
    const deleteSpy = vi.spyOn(service, "delete");
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const record = page.records[0];
    if (!record) throw new Error("Expected a list row.");
    const listHref = `${deletePaths.defaultList(deleteCtx.orgSlug, "Leads")}?page=2`;
    writeRecordListContext(deleteCtx.orgSlug, {
      module: "Leads",
      viewId: view.id,
      listHref,
      page: 2,
      perPage: 30,
      recordIds: page.records.map((row) => row.id),
    });
    function DeleteWrapper({ children }: { children: ReactNode }) {
      return (
        <ApiProvider orgSlug={deleteCtx.orgSlug} service={service}>
          {children}
        </ApiProvider>
      );
    }
    const user = userEvent.setup();
    render(
      <div>
        <LeadRecordScreen
          orgSlug={deleteCtx.orgSlug}
          recordId={record.id}
          paths={deletePaths}
          now={new Date("2026-06-01T12:00:00Z")}
        />
      </div>,
      { wrapper: DeleteWrapper },
    );
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeTruthy());
    const more = screen.getByRole("button", { name: "More Options" });
    await user.click(more);
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = await waitFor(() => screen.getByRole("alertdialog"));
    expect(dialog.textContent).toContain(
      `Are you sure you want to delete “${record.fields.Full_Name}”?`,
    );
    expect(
      within(dialog).getByText("Note: Related activities and drafts will also be deleted"),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith("Leads", [record.id]);
    });
    await waitFor(() => {
      expect(navigation.push).toHaveBeenCalledWith(listHref);
    });
    const raw = sessionStorage.getItem(recordListContextKey(deleteCtx.orgSlug, "Leads"));
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw ?? "") as { recordIds: string[] };
    expect(parsed.recordIds).not.toContain(record.id);
  });

  it("keeps the delete dialog open when delete fails", async () => {
    const deleteCtx = {
      ...ctx,
      orgId: "lead-screen-delete-fail-org",
      orgSlug: "lead-screen-delete-fail-org",
    };
    const deletePaths: LeadRecordPaths = {
      defaultList: (orgSlug, module) => `/crm/${orgSlug}/tab/${module}/list`,
      record: (orgSlug, module, recordId) => `/crm/${orgSlug}/tab/${module}/${recordId}`,
      edit: (orgSlug, module, recordId) => `/crm/${orgSlug}/tab/${module}/${recordId}/edit`,
      clone: (orgSlug, module, recordId) => `/crm/${orgSlug}/tab/${module}/${recordId}/clone`,
      merge: (orgSlug, module, recordId) => `/crm/${orgSlug}/tab/${module}/${recordId}/merge`,
    };
    const records = createFixtureRecordService(deleteCtx);
    const service = createClientRecordService(records, {
      listUsers: async () => [
        { userId: deleteCtx.userId, name: "Screen User", email: "screen@example.test" },
      ],
    });
    vi.spyOn(service, "delete").mockRejectedValueOnce(new Error("Server error"));
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const record = page.records[0];
    if (!record) throw new Error("Expected a list row.");
    function DeleteWrapper({ children }: { children: ReactNode }) {
      return (
        <ApiProvider orgSlug={deleteCtx.orgSlug} service={service}>
          {children}
        </ApiProvider>
      );
    }
    const user = userEvent.setup();
    render(
      <div>
        <LeadRecordScreen
          orgSlug={deleteCtx.orgSlug}
          recordId={record.id}
          paths={deletePaths}
          now={new Date("2026-06-01T12:00:00Z")}
        />
      </div>,
      { wrapper: DeleteWrapper },
    );
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeTruthy());
    const more = screen.getByRole("button", { name: "More Options" });
    await user.click(more);
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = await waitFor(() => screen.getByRole("alertdialog"));
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(screen.getByRole("alertdialog")).toBeTruthy();
      expect(within(dialog).getByText("Server error")).toBeTruthy();
    });
  });

  it("renders both Overview and Timeline tabs and switches between them", async () => {
    const service = createService();
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const record = page.records[0];
    if (!record) throw new Error("Expected seeded lead.");

    renderScreen(service, record.id);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toBeTruthy());

    const overviewTab = screen.getByRole("tab", { name: "Overview" });
    const timelineTab = screen.getByRole("tab", { name: "Timeline" });
    expect(overviewTab).toBeTruthy();
    expect(timelineTab).toBeTruthy();
    expect(overviewTab.getAttribute("aria-selected")).toBe("true");
    expect(timelineTab.getAttribute("aria-selected")).toBe("false");
    expect(screen.getByLabelText("Business card")).toBeTruthy();

    const user = userEvent.setup();

    await user.click(timelineTab);
    expect(timelineTab.getAttribute("aria-selected")).toBe("true");
    expect(overviewTab.getAttribute("aria-selected")).toBe("false");
    expect(screen.getByRole("heading", { level: 3, name: "Timeline History" })).toBeTruthy();

    const filterBtn = screen.getByRole("button", { name: "History filter" });
    expect(filterBtn).toBeTruthy();
    expect(document.querySelector("[data-timeline-filter-panel]")).toBeNull();

    await user.click(filterBtn);
    expect(document.querySelector("[data-timeline-filter-panel]")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Modules All Modules" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Users All Users" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Time Any Time" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sources All Sources" })).toBeTruthy();

    const applyBtn = screen.getByRole("button", { name: "Apply Filter" });
    expect((applyBtn as HTMLButtonElement).disabled).toBe(true);

    await user.click(filterBtn);
    expect(document.querySelector("[data-timeline-filter-panel]")).toBeNull();

    await user.click(overviewTab);
    expect(overviewTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByLabelText("Business card")).toBeTruthy();
    expect(screen.getByLabelText("Details card")).toBeTruthy();

    const details = screen.getByRole("region", { name: "Details card" });
    await user.click(within(details).getByRole("button", { name: "Edit Company" }));
    expect(screen.getByRole("textbox", { name: "Company" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox", { name: "Company" })).toBeNull();
  });

  it("shows not found for a missing record", async () => {
    const service = createService();
    renderScreen(service, "missing-record-id");
    await waitFor(() =>
      expect(screen.getByText("The requested page could not be found.")).toBeTruthy(),
    );
  });

  it("saves each clicked step at once and writes one timeline line per click", async () => {
    const service = createService();
    const created = await service.create("Leads", {
      Last_Name: "One click",
      Company: "Steps",
      Lead_Status: "Contacted",
    });
    renderScreen(service, created.id);
    const ribbon = await screen.findByRole("region", { name: "Lead status" });
    const user = userEvent.setup();
    for (const status of ["Lost Lead", "Junk Lead"]) {
      await user.click(within(ribbon).getByRole("button", { name: status }));
      await waitFor(() => expectLeadStatusEverywhere(status));
      expect((await service.get("Leads", created.id)).fields.Lead_Status).toBe(status);
    }
    const history = createFixtureRecordHistoryService(ctx);
    const timeline = await history.list("Leads", created.id, { perPage: 50 });
    expect(
      timeline.events.flatMap((event) =>
        event.changes
          .filter((change) => change.apiName === "Lead_Status")
          .map((change) => change.new),
      ),
    ).toEqual(expect.arrayContaining(["Lost Lead", "Junk Lead"]));
  });

  it.each([
    ["the status field is read-only", { field: true }],
    ["the record is locked", { locked: true }],
  ])(
    "disables the status bar when %s",
    async (_name, { field, locked }: { field?: boolean; locked?: boolean }) => {
      const service = createService();
      const created = await service.create("Leads", { Last_Name: "Fixed", Company: "Steps" });
      if (field) {
        const metadata = await service.getModule("Leads");
        vi.spyOn(service, "getModule").mockResolvedValue({
          ...metadata,
          fields: metadata.fields.map((item) =>
            item.apiName === "Lead_Status" ? { ...item, readOnly: true } : item,
          ),
        });
      }
      if (locked)
        vi.spyOn(service, "get").mockResolvedValue({
          ...created,
          fields: { ...created.fields, Locked__s: true },
        });
      renderScreen(service, created.id);
      const ribbon = await screen.findByRole("region", { name: "Lead status" });
      for (const button of within(ribbon).getAllByRole("button"))
        expect((button as HTMLButtonElement).disabled).toBe(true);
    },
  );
});

it("inline save writes one field and reloads audit values", async () => {
  const service = createService();
  const views = await service.listViews("Leads");
  const page = await service.list("Leads", {
    viewId: views.find((v) => v.isDefault)?.id ?? views[0]?.id ?? "missing",
    page: 1,
    perPage: 30,
  });
  const record = page.records[0];
  if (!record) throw new Error("Missing fixture record.");
  const update = vi.spyOn(service, "update");
  const get = vi.spyOn(service, "get");
  renderScreen(service, record.id);
  const details = await screen.findByRole("region", { name: "Details card" });
  const user = userEvent.setup();
  await user.click(within(details).getByRole("button", { name: "Edit Company" }));
  const input = screen.getByRole("textbox", { name: "Company" });
  await user.clear(input);
  await user.type(input, "Inline Company");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  expect(update).toHaveBeenCalledWith(
    "Leads",
    record.id,
    { Company: "Inline Company" },
    { seen: { Company: record.fields.Company ?? null } },
  );
  expect(get.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(within(details).getByRole("button", { name: "Edit Company value" }).textContent).toBe(
    "Inline Company",
  );
  const audit = details.querySelector('[data-detail-field="Modified_By"]');
  expect(audit?.textContent).toContain("Screen User");
});

it("inline server field error keeps draft and leaves the record unchanged", async () => {
  const service = createService();
  const views = await service.listViews("Leads");
  const page = await service.list("Leads", {
    viewId: views[0]?.id ?? "missing",
    page: 1,
    perPage: 30,
  });
  const record = page.records[0];
  if (!record) throw new Error("Missing fixture record.");
  const { ValidationError } = await import("@crm/core/errors");
  vi.spyOn(service, "update").mockRejectedValue(
    new ValidationError({ Company: ["Company rejected."] }),
  );
  renderScreen(service, record.id);
  const details = await screen.findByRole("region", { name: "Details card" });
  const user = userEvent.setup();
  await user.click(within(details).getByRole("button", { name: "Edit Company" }));
  await user.type(screen.getByRole("textbox", { name: "Company" }), " draft");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Company rejected.")).toBeTruthy();
  expect(details.querySelector('[data-detail-field="Company"]')?.textContent).toContain(
    "Company rejected.",
  );
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(within(details).getByRole("button", { name: "Edit Company value" }).textContent).toBe(
    record.fields.Company,
  );
});

it("keeps raw layout decisions when rendering translated detail sections", async () => {
  const service = createService();
  const views = await service.listViews("Leads");
  const view = views.find((item) => item.isDefault);
  if (!view) throw new Error("Missing default view");
  const list = await service.list("Leads", { viewId: view.id, page: 1, perPage: 10 });
  const record = list.records[0];
  if (!record) throw new Error("Missing lead");
  const { container } = renderScreen(service, record.id, "tr");
  await screen.findByRole("button", { name: "Detayları sakla" });
  expect(container.querySelector('[data-detail-section="Müşteri Adayı Resmi"]')).toBeNull();
  expect(container.querySelector('[data-detail-section="Adres Bilgileri"]')).toBeTruthy();
});
