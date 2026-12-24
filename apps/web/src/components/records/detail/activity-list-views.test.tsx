import type { RecordData } from "@crm/core/records";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { resetPreferenceStoreForTests } from "@/lib/preferences";
import type { ParentActivityCategory } from "@/lib/records/parent-activities";
import { render } from "@/test/render";

const fields = [
  { apiName: "Subject", label: "Subject", dataType: "text" },
  { apiName: "Priority", label: "Priority", dataType: "picklist" },
  ...["A", "B", "C", "D", "E", "F"].map((name) => ({
    apiName: name,
    label: `Field ${name}`,
    dataType: "text",
  })),
];
vi.mock("@/lib/api/client/hooks", () => ({
  useUserNames: () => ({}),
  useModuleProjection: (apiName: string) => ({ data: { apiName, layout: [], fields } }),
}));
const activity = (id: string, date: string | null, extra: RecordData["fields"] = {}) => ({
  id,
  subject: id,
  href: `/${id}`,
  dateText: date,
  date,
  ownerName: "Ada",
  details: [],
  record: { id, fields: extra },
});
const open: ParentActivityCategory[] = [
  {
    kind: "task",
    count: 3,
    rows: [
      activity("Late task", "2026-12-20", { A: "zeta" }),
      activity("Next task", "2026-12-28", { A: "alpha" }),
      activity("Someday", null),
    ],
  },
  { kind: "meeting", count: 1, rows: [activity("Meeting", "2026-12-24T09:00:00Z")] },
  { kind: "call", count: 0, rows: [] },
];
vi.mock("@/lib/records/use-parent-activities", () => ({
  useParentActivities: () => ({ open, closed: open, isLoading: false, isError: false }),
}));

import { ActivityCardControls } from "./activity-card-view";
import { ParentActivitiesCardBody } from "./parent-activities-card-body";

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetPreferenceStoreForTests();
});

const card = {
  parentModule: "Leads",
  parentRecord: { id: "1", fields: {} },
  recordPath: () => "#",
} as const;
const show = (variant: "open" | "closed") =>
  render(
    <>
      <ActivityCardControls {...card} variant={variant} title="Activities" />
      <main>
        <ParentActivitiesCardBody {...card} variant={variant} />
      </main>
    </>,
  );
const body = () => within(screen.getByRole("main"));
const names = () =>
  body()
    .getAllByRole("link")
    .map((link) => link.textContent);
async function view(from: string, to: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: from }));
  await user.click(await screen.findByRole("menuitemradio", { name: to }));
}

test("puts all kinds in one list by date, closed ones latest first", async () => {
  show("open");
  await view("Column View", "Chronological View");
  expect(names()).toEqual(["Late task", "Meeting", "Next task", "Someday"]);
  cleanup();
  show("closed");
  await view("Column View", "Chronological View");
  expect(names()).toEqual(["Next task", "Meeting", "Late task", "Someday"]);
});

test("sorts the table of a kind and shows the fields that were added, five at most", async () => {
  const user = userEvent.setup();
  show("open");
  await view("Column View", "Tab View");
  await user.click(body().getByRole("button", { name: "Subject" }));
  await user.click(body().getByRole("button", { name: "Subject" }));
  expect(names()).toEqual(["Someday", "Next task", "Late task"]);

  await user.click(screen.getByRole("button", { name: "Customize" }));
  const dialog = await screen.findByRole("dialog");
  // What the card shows anyway is not offered.
  expect(within(dialog).queryByRole("checkbox", { name: "Priority" })).toBeNull();
  for (const name of ["A", "B", "C", "D", "E"])
    await user.click(within(dialog).getByRole("checkbox", { name: `Field ${name}` }));
  expect(within(dialog).getByRole<HTMLInputElement>("checkbox", { name: "Field F" }).disabled).toBe(
    true,
  );
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  await user.click(body().getByRole("button", { name: "Field A" }));
  // Empty values stay last.
  expect(names()).toEqual(["Next task", "Late task", "Someday"]);
  expect(body().getByText("zeta")).toBeTruthy();
});

test("enlarges the card", async () => {
  const user = userEvent.setup();
  show("open");
  await user.click(screen.getByRole("button", { name: "Expand" }));
  const dialog = await screen.findByRole("dialog", { name: "Activities" });
  expect(within(dialog).getByRole("link", { name: "Meeting" })).toBeTruthy();
  await user.click(within(dialog).getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
