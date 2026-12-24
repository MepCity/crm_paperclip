import { DOTTED_DAY_FIRST_FORMAT } from "@crm/core/format";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FormatProvider } from "@/lib/format-context";
import { render } from "@/test/render";
import * as api from "./api";
import { MyJobsScreen } from "./my-jobs-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/api/client/hooks", () => ({
  useUsers: () => ({
    data: [
      { userId: "u1", name: "User 1", email: "u1@example.com" },
      { userId: "u2", name: "User 2", email: "u2@example.com" },
    ],
  }),
}));

vi.mock("@/modules/blueprints/blueprint-jobs", () => ({
  BlueprintJobs: ({ orgSlug }: { orgSlug: string }) => <p>Transitions of {orgSlug}</p>,
}));

vi.mock("./api", () => ({
  fetchApprovalCounts: vi.fn(),
  fetchQueue: vi.fn(),
  fetchApprovalDetail: vi.fn(),
  decideApprovalAction: vi.fn(),
}));

describe("MyJobsScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(api.fetchApprovalCounts).mockResolvedValue({
      blueprint: 0,
      approval: 2,
      review: 1,
      image_validation: 0,
    });

    vi.mocked(api.fetchQueue).mockImplementation(async (_org, query) => {
      if (query?.type === "approval") {
        return {
          items: [
            {
              id: "req-appr-1",
              kind: "approval",
              recordId: "deal-appr-1",
              recordLabel: "Mega Deal 2026",
              module: "Deals",
              reviewFieldCount: 0,
              processId: "proc-appr-1",
              processName: "Satış Onayı",
              step: 1,
              stepName: "Yönetici Adımı",
              status: "pending",
              submitter: { id: "user-dev", name: "Dev User" },
              submittedAt: "2026-11-05T08:00:00Z",
            },
          ],
          nextCursor: null,
        };
      }
      return {
        items: [
          {
            id: "req-1",
            kind: "review",
            recordId: "deal-1",
            recordLabel: "Büyük Satış Anlaşması",
            module: "Deals",
            reviewFieldCount: 3,
            processId: "proc-1",
            processName: "Büyük Fırsat Doğrulama",
            step: 1,
            stepName: "İnceleme",
            status: "waiting_review",
            submitter: { id: "user-dev", name: "Dev User" },
            submittedAt: "2026-11-05T08:00:00Z",
          },
        ],
        nextCursor: null,
      };
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("renders 4 tabs with counts and defaults to Reviews", async () => {
    render(<MyJobsScreen orgSlug="test-org" />);

    await waitFor(() => {
      expect(api.fetchApprovalCounts).toHaveBeenCalledWith("test-org");
      expect(api.fetchQueue).toHaveBeenCalledWith(
        "test-org",
        expect.objectContaining({ type: "review" }),
        expect.any(AbortSignal),
      );
    });

    // Check tabs
    expect(screen.getByRole("tab", { name: /Blueprint/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Approvals/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Reviews/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Image Validation/ })).toBeTruthy();

    // Check count badges
    expect(screen.getByText("2")).toBeTruthy(); // approval count

    // Check record in review table
    expect(screen.getByText("Büyük Satış Anlaşması")).toBeTruthy();
    expect(screen.getByText("Büyük Fırsat Doğrulama")).toBeTruthy();
  });

  it("shows the review logs link only on the Reviews tab and marks the selected tab bold", async () => {
    const user = userEvent.setup();
    render(<MyJobsScreen orgSlug="test-org" />);

    expect(screen.getByRole("link", { name: "Review Logs" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Reviews/ }).className).toContain("font-bold");

    await user.click(screen.getByRole("tab", { name: /Approvals/ }));
    expect(screen.queryByRole("link", { name: "Review Logs" })).toBeNull();
  });

  it("status menu has a search box, left check mark and no placeholder", async () => {
    const user = userEvent.setup();
    render(<MyJobsScreen orgSlug="test-org" />);

    await user.click(screen.getByRole("button", { name: /All Statuses/ }));
    const search = screen.getByRole("textbox", { name: "Search" });
    expect(search.getAttribute("placeholder")).toBeNull();
    await user.type(search, "Approved");
    expect(screen.getByRole("button", { name: "Approved" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "In review" })).toBeNull();
  });

  it("shows the waiting transitions on the Blueprint tab, also from the address", async () => {
    const user = userEvent.setup();
    render(<MyJobsScreen orgSlug="test-org" />);

    const blueprintTab = screen.getByRole("tab", { name: /Blueprint/ });
    await user.click(blueprintTab);

    expect(screen.getByText("Transitions of test-org")).toBeTruthy();
    cleanup();
    render(<MyJobsScreen orgSlug="test-org" initialTab="blueprint" />);
    expect(screen.getByText("Transitions of test-org")).toBeTruthy();
  });

  it("switches to Vision tab and shows empty state", async () => {
    const user = userEvent.setup();
    render(<MyJobsScreen orgSlug="test-org" />);

    const visionTab = screen.getByRole("tab", { name: /Image Validation/ });
    await user.click(visionTab);

    expect(screen.getByText("Pending Images")).toBeTruthy();
    expect(screen.getByText("No pending approvals")).toBeTruthy();
  });

  it("switches to the Approvals tab and displays approval columns", async () => {
    const user = userEvent.setup();

    render(<MyJobsScreen orgSlug="test-org" />);

    const approvalTab = screen.getByRole("tab", { name: /Approvals/ });
    await user.click(approvalTab);

    await waitFor(() => {
      expect(api.fetchQueue).toHaveBeenCalledWith(
        "test-org",
        expect.objectContaining({ type: "approval" }),
        expect.any(AbortSignal),
      );
    });

    expect(screen.getByText("Mega Deal 2026")).toBeTruthy();
    expect(screen.getByText("Satış Onayı")).toBeTruthy();
    expect(screen.getByText("1. Yönetici Adımı")).toBeTruthy();
  });

  it("ignores the slow answer of a tab the user already left", async () => {
    const user = userEvent.setup();
    const answers: Record<string, (label: string) => void> = {};
    vi.mocked(api.fetchQueue).mockImplementation(
      (_org, query) =>
        new Promise((resolve) => {
          answers[query?.type ?? ""] = (label) =>
            resolve({
              items: [
                {
                  id: label,
                  kind: query?.type === "approval" ? "approval" : "review",
                  recordId: label,
                  recordLabel: label,
                  module: "Deals",
                  processId: "p",
                  processName: "Process",
                  reviewFieldCount: 1,
                  step: 1,
                  stepName: "Step",
                  status: "pending",
                  submitter: { id: "u", name: "User" },
                  submittedAt: "2026-11-05T08:00:00Z",
                },
              ],
              nextCursor: null,
            });
        }),
    );
    render(<MyJobsScreen orgSlug="test-org" />);
    await user.click(screen.getByRole("tab", { name: /Approvals/ }));
    await act(async () => answers.approval?.("Approval row"));
    await act(async () => answers.review?.("Late review row"));
    expect(screen.getByText("Approval row")).toBeTruthy();
    expect(screen.queryByText("Late review row")).toBeNull();
  });

  it("adds the next page of a long queue and stops at its end", async () => {
    const user = userEvent.setup();
    const row = (id: string) => ({
      id,
      kind: "approval" as const,
      recordId: id,
      recordLabel: `Deal ${id}`,
      module: "Deals",
      processId: "p",
      processName: "Process",
      reviewFieldCount: 0,
      step: 1,
      stepName: "Step",
      status: "pending" as const,
      submitter: { id: "u", name: "User" },
      submittedAt: "2026-11-05T08:00:00Z",
    });
    vi.mocked(api.fetchQueue).mockImplementation(async (_org, query) =>
      query?.cursor === "after-1"
        ? { items: [row("2")], nextCursor: null }
        : { items: [row("1")], nextCursor: "after-1" },
    );
    render(<MyJobsScreen orgSlug="test-org" />);
    await user.click(screen.getByRole("tab", { name: /Approvals/ }));
    await user.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Deal 2")).toBeTruthy();
    expect(screen.getByText("Deal 1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("lets only an administrator list everybody's requests", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<MyJobsScreen orgSlug="test-org" />);
    expect(screen.queryByLabelText("Show")).toBeNull();
    rerender(<MyJobsScreen orgSlug="test-org" isAdmin />);
    // Reviews have no row of filters above their table.
    expect(screen.queryByLabelText("Show")).toBeNull();
    await user.click(screen.getByRole("tab", { name: /Approvals/ }));
    await user.selectOptions(screen.getByLabelText("Show"), "all");
    expect(api.fetchQueue).toHaveBeenLastCalledWith(
      "test-org",
      expect.objectContaining({ scope: "all" }),
      expect.any(AbortSignal),
    );
  });

  it("gives the Approvals tab its filter panel, sort and history link", async () => {
    const user = userEvent.setup();
    render(<MyJobsScreen orgSlug="test-org" />);
    expect(screen.queryByRole("link", { name: "Approval History" })).toBeNull();
    expect(screen.queryByTestId("approval-filter-panel")).toBeNull();
    await user.click(screen.getByRole("tab", { name: /Approvals/ }));

    expect(screen.getByRole("link", { name: "Approval History" }).getAttribute("href")).toBe(
      "/crm/test-org/tab/Approvals/history?type=approval",
    );
    const panel = screen.getByTestId("approval-filter-panel");
    expect(panel.textContent).toContain("Submitted On");
    expect(panel.textContent).toContain("Approval Process Name");
    expect(panel.textContent).toContain("Requester Name");

    await user.selectOptions(screen.getByLabelText("Sort by"), "record_asc");
    expect(api.fetchQueue).toHaveBeenLastCalledWith(
      "test-org",
      expect.objectContaining({ type: "approval", sort: "record_asc" }),
      expect.any(AbortSignal),
    );

    await user.type(screen.getByLabelText("Record Name"), "Mega");
    await user.type(screen.getByLabelText("Approval Process Name"), "Satış");
    await user.selectOptions(screen.getByLabelText("Requester Name"), "u2");
    await user.selectOptions(screen.getByLabelText("Record Owner"), "u2");
    // Typing alone asks nothing; Apply does.
    expect(api.fetchQueue).not.toHaveBeenLastCalledWith(
      "test-org",
      expect.objectContaining({ record: "Mega" }),
      expect.any(AbortSignal),
    );
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(api.fetchQueue).toHaveBeenLastCalledWith(
      "test-org",
      expect.objectContaining({
        type: "approval",
        record: "Mega",
        process: "Satış",
        submitter: "u2",
        owner: "u2",
        sort: "record_asc",
      }),
      expect.any(AbortSignal),
    );

    await user.click(screen.getByRole("button", { name: "Clear" }));
    const last = vi.mocked(api.fetchQueue).mock.lastCall?.[1];
    expect(last?.record).toBeUndefined();
    expect(last?.submitter).toBeUndefined();
    expect(last?.owner).toBeUndefined();
  });
  it("reads the submission days in the user's date format and time zone", async () => {
    const user = userEvent.setup();
    render(
      <FormatProvider format={{ ...DOTTED_DAY_FIRST_FORMAT, timeZone: "Europe/Istanbul" }}>
        <MyJobsScreen orgSlug="test-org" />
      </FormatProvider>,
    );
    await user.click(screen.getByRole("tab", { name: /Approvals/ }));
    const from = screen.getByLabelText<HTMLInputElement>("From");
    expect(from.placeholder).toBe("DD.MM.YYYY");
    // Half a day is not "no day": Apply waits for the rest.
    await user.type(from, "04.11.");
    expect(screen.getByRole("button", { name: "Apply" })).toHaveProperty("disabled", true);
    expect(screen.getByText("Enter a date as DD.MM.YYYY.")).toBeTruthy();
    await user.type(from, "2026");
    await user.type(screen.getByLabelText("To"), "05.11.2026");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(api.fetchQueue).toHaveBeenLastCalledWith(
      "test-org",
      expect.objectContaining({
        from: "2026-11-03T21:00:00.000Z",
        to: "2026-11-05T21:00:00.000Z",
      }),
      expect.any(AbortSignal),
    );
  });
});
