// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { enrollRecords, fetchCadences, fetchRecordCadences, unenrollRecord } from "./api";
import { EnrollCadenceDialog } from "./enroll-cadence-dialog";
import type { CadenceSummary, RecordCadenceEnrollmentItem } from "./types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./api");
vi.mock("@/lib/api/client/hooks", () => ({ useUserNames: () => ({ u1: "Synthetic Maker" }) }));

const cadence = (id: string, name: string, status = "active") =>
  ({
    id,
    name,
    status,
    module: "Leads",
    createdAt: "2026-11-10T00:00:00Z",
    createdBy: "u1",
  }) as CadenceSummary;
const run = (id: string, cadenceId: string, status: string) =>
  ({ id, cadenceId, status }) as RecordCadenceEnrollmentItem;

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(fetchCadences).mockResolvedValue([cadence("c1", "First"), cadence("c2", "Second")]);
});
afterEach(cleanup);

function show(mode: "enroll" | "unenroll", language: "en" | "tr" = "en") {
  const onSuccess = vi.fn();
  render(
    <LanguageProvider language={language}>
      <QueryClientProvider client={new QueryClient()}>
        <EnrollCadenceDialog
          isOpen
          mode={mode}
          onOpenChange={() => {}}
          orgSlug="demo"
          module="Leads"
          recordIds={["a", "b"]}
          onSuccess={onSuccess}
        />
      </QueryClientProvider>
    </LanguageProvider>,
  );
  return onSuccess;
}

it("lists the cadences, searches them and enrolls into the chosen one", async () => {
  vi.mocked(enrollRecords).mockResolvedValue({ enrolled: [1, 2], skippedCount: 0 });
  const onSuccess = show("enroll");
  await screen.findByRole("radio", { name: "First" });
  expect(screen.getAllByText("Synthetic Maker")).toHaveLength(2);
  const enroll = screen.getByRole("button", { name: "Enroll" }) as HTMLButtonElement;
  expect(enroll.disabled).toBe(true);
  await userEvent.type(screen.getByRole("textbox", { name: "Search" }), "sec");
  expect(screen.queryByRole("radio", { name: "First" })).toBeNull();
  await userEvent.click(screen.getByRole("radio", { name: "Second" }));
  await userEvent.click(enroll);
  await waitFor(() => expect(onSuccess).toHaveBeenCalledWith({ enrolledCount: 2 }));
  expect(enrollRecords).toHaveBeenCalledWith("demo", "c2", {
    recordModule: "Leads",
    recordIds: ["a", "b"],
  });
});

it("takes only running records out of the chosen cadence", async () => {
  vi.mocked(fetchRecordCadences).mockImplementation(async (_org, _module, id) =>
    id === "a"
      ? [run("r1", "c1", "active"), run("r2", "c2", "active")]
      : [run("r3", "c1", "completed")],
  );
  const onSuccess = show("unenroll");
  await userEvent.click(await screen.findByRole("radio", { name: "First" }));
  await userEvent.click(screen.getByRole("button", { name: "Unenroll" }));
  await waitFor(() => expect(onSuccess).toHaveBeenCalledWith({ enrolledCount: 1 }));
  expect(vi.mocked(unenrollRecord).mock.calls).toEqual([["demo", "r1"]]);
});

it("takes records out of a cadence that was turned off, but not into it", async () => {
  vi.mocked(fetchCadences).mockImplementation(async (_org, filters) =>
    [
      cadence("c1", "First"),
      cadence("c3", "Turned off", "inactive"),
      cadence("c4", "Never published", "draft"),
    ].filter(({ status }) => filters?.status === "all" || status === filters?.status),
  );
  show("unenroll");
  expect(await screen.findByRole("radio", { name: "Turned off" })).toBeDefined();
  expect(screen.queryByRole("radio", { name: "Never published" })).toBeNull();
  cleanup();
  show("enroll");
  await screen.findByRole("radio", { name: "First" });
  expect(screen.queryByRole("radio", { name: "Turned off" })).toBeNull();
});

it("goes on after a record that may not be changed and says how many failed", async () => {
  vi.mocked(fetchRecordCadences).mockImplementation(async (_org, _module, id) => [
    run(`r-${id}`, "c1", "active"),
  ]);
  vi.mocked(unenrollRecord).mockRejectedValueOnce(new Error("Not allowed."));
  const onSuccess = show("unenroll");
  await userEvent.click(await screen.findByRole("radio", { name: "First" }));
  await userEvent.click(screen.getByRole("button", { name: "Unenroll" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "1 of 2 records failed. The others were saved. Not allowed.",
  );
  expect(vi.mocked(unenrollRecord).mock.calls.map(([, id]) => id)).toEqual(["r-a", "r-b"]);
  expect(onSuccess).not.toHaveBeenCalled();
});

it("does not report records as enrolled that were enrolled before", async () => {
  vi.mocked(enrollRecords).mockResolvedValue({ enrolled: [], skippedCount: 2 });
  const onSuccess = show("enroll");
  await userEvent.click(await screen.findByRole("radio", { name: "First" }));
  await userEvent.click(screen.getByRole("button", { name: "Enroll" }));
  expect((await screen.findByRole("alert")).textContent).toContain("already enrolled");
  expect(onSuccess).not.toHaveBeenCalled();
});

it("says so when no record is in the cadence", async () => {
  vi.mocked(fetchRecordCadences).mockResolvedValue([]);
  const onSuccess = show("unenroll");
  await userEvent.click(await screen.findByRole("radio", { name: "First" }));
  await userEvent.click(screen.getByRole("button", { name: "Unenroll" }));
  expect((await screen.findByRole("alert")).textContent).toContain("None of the selected records");
  expect(onSuccess).not.toHaveBeenCalled();
});

it("renders in Turkish", async () => {
  vi.mocked(fetchCadences).mockResolvedValue([]);
  show("enroll", "tr");
  expect(screen.getByRole("heading", { name: "Cadence’leri Seç" })).toBeDefined();
  expect(await screen.findByText("Cadence bulunamadı.")).toBeDefined();
  expect(screen.getByRole("button", { name: "Kaydet" })).toBeDefined();
});
