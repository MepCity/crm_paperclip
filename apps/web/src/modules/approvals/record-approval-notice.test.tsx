// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import * as api from "./api";
import { RecordApprovalNotice, useRecordApproval } from "./record-approval-notice";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./api", () => ({ fetchRecordApproval: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function Probe({ module }: { module: string }) {
  const approval = useRecordApproval("demo", module, "r1");
  return approval ? <RecordApprovalNotice approval={approval} /> : <p>none</p>;
}

function renderProbe(module: string, language: "en" | "tr" = "en") {
  return render(
    <LanguageProvider language={language}>
      <QueryClientProvider client={new QueryClient()}>
        <Probe module={module} />
      </QueryClientProvider>
    </LanguageProvider>,
  );
}

const pending = {
  requestId: "q1",
  processName: "Big deals",
  submittedAt: "2026-12-01T10:00:00.000Z",
  approvers: [
    { id: "u1", name: "Ayşe Demir" },
    { id: "u2", name: "John Smith" },
  ],
  canEdit: false,
  canDelete: false,
};

describe("RecordApprovalNotice", () => {
  it("says the record waits for approval and who decides", async () => {
    vi.mocked(api.fetchRecordApproval).mockResolvedValue(pending);
    renderProbe("Deals");
    expect(
      await screen.findByText("This record is waiting for approval (Big deals)."),
    ).toBeDefined();
    expect(screen.getByText("To be decided by: Ayşe Demir, John Smith")).toBeDefined();
    expect(
      screen.getByText("Only the approvers and administrators can change it until the decision."),
    ).toBeDefined();
  });

  it("speaks Turkish and leaves out the lock line for an approver", async () => {
    vi.mocked(api.fetchRecordApproval).mockResolvedValue({ ...pending, canEdit: true });
    renderProbe("Deals", "tr");
    expect(await screen.findByText("Bu kayıt onay bekliyor (Big deals).")).toBeDefined();
    expect(screen.queryByText(/yalnız onaylayanlar/)).toBeNull();
  });

  it("shows each open stage with its own approver and the matched rule", async () => {
    vi.mocked(api.fetchRecordApproval).mockResolvedValue({
      ...pending,
      rulePosition: 2,
      stages: [
        { step: 1, name: "First stage", approvers: [{ id: "a", name: "Approver A" }] },
        { step: 3, name: "Third stage", approvers: [{ id: "b", name: "Approver B" }] },
      ],
    });
    renderProbe("Deals");
    expect(await screen.findByText("Rule 2")).toBeDefined();
    expect(screen.getByText("First stage — Approver A")).toBeDefined();
    expect(screen.getByText("Third stage — Approver B")).toBeDefined();
  });

  it("offers resubmission in Turkish for an eligible rejection", async () => {
    const user = userEvent.setup();
    const resubmit = vi.fn(async () => {});
    render(
      <LanguageProvider language="tr">
        <RecordApprovalNotice
          approval={{ ...pending, status: "rejected", canResubmit: true }}
          resubmit={resubmit}
        />
      </LanguageProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Yeniden Gönder" }));
    await waitFor(() => expect(resubmit).toHaveBeenCalledTimes(1));
  });

  it("asks nothing for a module no process can watch", async () => {
    renderProbe("Notes");
    expect(screen.getByText("none")).toBeDefined();
    expect(api.fetchRecordApproval).not.toHaveBeenCalled();
  });
});
