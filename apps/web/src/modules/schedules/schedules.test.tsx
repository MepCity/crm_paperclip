import type { StoredSchedule } from "@crm/core/functions/model";
import type { Repeat } from "@crm/core/functions/recurrence";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { ScheduleForm } from "./schedule-form";
import { ScheduleList } from "./schedule-list";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: { saveSchedule: vi.fn(), setScheduleActive: vi.fn(), deleteSchedule: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);
vi.mock("@/modules/functions/actions", () => ({}));

const schedule = (values: Partial<StoredSchedule> = {}): StoredSchedule =>
  ({
    id: "s",
    revision: 2,
    name: "Nightly",
    description: "",
    functionId: "fn",
    functionName: "Remind",
    startDate: "2099-01-31",
    startTime: "03:00",
    repeat: { kind: "monthly" },
    end: { kind: "never" },
    active: true,
    finished: false,
    ownerId: "ada",
    nextRunAt: "2099-01-31T00:00:00.000Z",
    lastRun: null,
    ...values,
  }) as StoredSchedule;

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  actions.setScheduleActive.mockResolvedValue({ ok: true, value: schedule() });
  actions.saveSchedule.mockResolvedValue({ ok: true, value: schedule() });
});
const show = (children: React.ReactNode, language: "en" | "tr" = "en") =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider format={DEFAULT_FORMAT}>{children}</FormatProvider>
    </LanguageProvider>,
  );
const form = (stored: StoredSchedule, language: "en" | "tr" = "en") =>
  show(
    <ScheduleForm
      orgSlug="acme"
      schedule={stored}
      functions={[{ id: "fn", name: "Remind" }]}
      users={[{ id: "ada", name: "Ada" }]}
      timeZone="Europe/Istanbul"
      runs={[]}
    />,
    language,
  );

it("filters the list and switches a schedule", async () => {
  const user = userEvent.setup();
  show(
    <ScheduleList
      orgSlug="acme"
      schedules={[
        schedule(),
        schedule({
          id: "h",
          name: "Often",
          active: false,
          repeat: { kind: "hourly", every: 2 },
          nextRunAt: null,
        }),
      ]}
    />,
    "tr",
  );
  expect(screen.getByRole("cell", { name: "2 saatte bir" })).toBeTruthy();
  await user.click(screen.getByRole("switch", { name: "Often etkin" }));
  expect(actions.setScheduleActive).toHaveBeenCalledWith("acme", "h", true);
  await user.click(screen.getByRole("button", { name: "Sıklık filtresi Sıklık" }));
  await user.click(screen.getByRole("option", { name: "Ayda bir" }));
  expect(screen.queryByRole("link", { name: "Often" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Durum filtresi Durum" }));
  await user.click(screen.getByRole("option", { name: "Aktif Değil" }));
  expect(screen.getByText("Eşleşen program yok.")).toBeTruthy();
});

it.each<[string, Repeat]>([
  ["once", { kind: "once" }],
  ["hourly", { kind: "hourly", every: 3 }],
  ["daily", { kind: "daily" }],
  ["weekly", { kind: "weekly" }],
  ["monthly", { kind: "monthly" }],
  ["yearly", { kind: "yearly" }],
  ["days", { kind: "custom_day", every: 2, skipWeekend: true }],
  ["weeks", { kind: "custom_week", every: 2, days: [1, 5] }],
  ["months", { kind: "custom_month", every: 2, ordinal: "last", weekday: 0 }],
  ["years", { kind: "custom_year", every: 1, ordinal: "second", weekday: 3 }],
])("gives %s back as it was stored", async (_, repeat) => {
  const user = userEvent.setup();
  form(schedule({ repeat }));
  await user.type(screen.getByLabelText("Schedule Name *"), "!");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(actions.saveSchedule).toHaveBeenCalledWith(
      "acme",
      expect.objectContaining({ name: "Nightly!", repeat, end: { kind: "never" } }),
      expect.objectContaining({ id: "s", revision: 2 }),
    ),
  );
});

it("shows the next times with month ends, and saves only what is complete", async () => {
  const user = userEvent.setup();
  form(schedule());
  const next = screen.getByRole("region", { name: "Next runs" });
  expect(next.querySelectorAll("li").length).toBe(5);
  expect(next.textContent).toMatch(/28/);
  expect(screen.getByText(/last day of the month/)).toBeTruthy();
  await user.selectOptions(screen.getByLabelText("End"), "after");
  await user.clear(screen.getByLabelText("Number of runs"));
  const save = screen.getByRole("button", { name: "Save" });
  expect(save.hasAttribute("disabled")).toBe(true);
  await user.type(screen.getByLabelText("Number of runs"), "2");
  expect(screen.getByRole("region", { name: "Next runs" }).querySelectorAll("li").length).toBe(2);
  actions.saveSchedule.mockResolvedValue({
    ok: false,
    message: "x",
    fields: { startDate: ["past"] },
  });
  await user.click(save);
  expect((await screen.findByRole("alert")).textContent).toBe("Start date: this time has passed");
});
