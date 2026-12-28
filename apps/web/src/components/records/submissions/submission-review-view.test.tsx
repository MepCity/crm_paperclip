import type { ModuleMetadata } from "@crm/core/records";
import type { SubmissionReview } from "@crm/core/webforms";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiProvider, type ClientRecordService } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { SubmissionReviewView } from "./submission-review-view";
import { WaitingSubmissionsNotice } from "./waiting-submissions-notice";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const api = vi.fn();
vi.mock("@/lib/api/client/fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/client/fetch")>()),
  apiFetch: (...args: unknown[]) => api(...args),
}));

const names = ["Company", "Phone", "City", "Email"];
const metadata = {
  apiName: "Leads",
  singularLabel: "Lead",
  pluralLabel: "Leads",
  businessCardFields: [],
  layout: [],
  fields: names.map((apiName) => ({ apiName, label: apiName, dataType: "text" })),
} as unknown as ModuleMetadata;
const service = {
  getModule: async () => metadata,
  listUsers: async () => [],
  get: async () => ({
    id: "lead-1",
    fields: { Full_Name: "Ayşe Yılmaz", Company: "Isı AŞ", Phone: null, Email: "a@example.com" },
  }),
} as unknown as ClientRecordService;
const submission: SubmissionReview = {
  id: "s-1",
  formId: "f-1",
  formName: "Contact us",
  module: "Leads",
  name: "Yılmaz",
  email: "a@example.com",
  reason: "duplicate_pending_approval",
  createdAt: "2026-12-22T10:00:00.000Z",
  canDecide: true,
  canCreate: true,
  decision: null,
  decidedBy: null,
  decidedAt: null,
  recordId: null,
  hiddenFieldCount: 1,
  matches: [{ id: "lead-1", name: "Ayşe Yılmaz", fields: {} }],
  fields: [
    { apiName: "Company", label: "Company", value: "Yeni AŞ", editable: true },
    { apiName: "Phone", label: "Phone", value: "0212", editable: true },
    { apiName: "City", label: "City", value: "İzmir", editable: false },
    { apiName: "Email", label: "Email", value: "a@example.com", editable: true },
  ],
};

const onClose = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  api.mockImplementation(async (_org, _path, options) =>
    options ? { recordId: "lead-1" } : submission,
  );
});
afterEach(cleanup);
const show = () =>
  render(
    <ApiProvider orgSlug="org" service={service}>
      <SubmissionReviewView id="s-1" onClose={onClose} />
    </ApiProvider>,
  );

test("the waiting notice only queries modules that support web forms", async () => {
  api.mockResolvedValue({ total: 2 });
  const notice = (module: string) => (
    <ApiProvider orgSlug="org" service={service}>
      <WaitingSubmissionsNotice module={module} />
    </ApiProvider>
  );
  const { rerender } = render(notice("Deals"));
  await act(async () => {});
  expect(api).not.toHaveBeenCalled();
  expect(screen.queryByRole("link")).toBeNull();

  rerender(notice("Leads"));
  expect(await screen.findByRole("link")).toHaveProperty(
    "pathname",
    "/crm/org/tab/Leads/submissions",
  );
  expect(api).toHaveBeenCalledExactlyOnceWith(
    "org",
    "/crm/v2.1/webform_submissions?state=waiting&page=1&per_page=20&module=Leads",
  );

  rerender(notice("CustomModule1"));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      "org",
      "/crm/v2.1/webform_submissions?state=waiting&page=1&per_page=20&module=CustomModule1&notice=1",
    ),
  );
});

test("fills empty fields by default and merges the picked ones", async () => {
  const user = userEvent.setup();
  show();
  const useCompany = (await screen.findByRole("radio", {
    name: "Use the submitted Company",
  })) as HTMLInputElement;
  expect(useCompany.checked).toBe(false);
  const usePhone = screen.getByRole("radio", { name: "Use the submitted Phone" });
  expect((usePhone as HTMLInputElement).checked).toBe(true);
  // Equal values and fields the member may not edit offer no choice.
  expect(screen.queryByRole("radio", { name: /Email|City/ })).toBeNull();
  expect(screen.getByText(/1 submitted fields are hidden/)).toBeTruthy();

  await user.click(useCompany);
  await user.click(screen.getByRole("button", { name: "Merge into existing" }));
  await waitFor(() => expect(push).toHaveBeenCalledWith("/crm/org/tab/Leads/lead-1"));
  expect(api).toHaveBeenCalledWith("org", "/crm/v2.1/webform_submissions/s-1/actions/merge", {
    method: "POST",
    body: { recordId: "lead-1", fields: ["Company", "Phone"] },
  });
});

test("rejects after a confirmation and tells when somebody decided first", async () => {
  const user = userEvent.setup();
  show();
  api.mockImplementation(async (_org, _path, options) => {
    if (options) throw new Error("Another user has already merged this submission.");
    return submission;
  });
  await user.click(await screen.findByRole("button", { name: "Reject" }));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Reject" }),
  );
  expect((await screen.findByRole("alert")).textContent).toContain("already merged");
  expect(onClose).not.toHaveBeenCalled();
});
