import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { layoutDayBars, offHours, shiftWall, wallAt } from "./calendar-interactions";
import { CalendarMonthGrid } from "./calendar-month-grid";
import { CalendarTimeGrid } from "./calendar-time-grid";
import type { CalendarEvent } from "./layout-timed-events";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const date = "2026-10-22";
const meeting: CalendarEvent = {
  id: "meeting",
  title: "Planning",
  start: `${date}T09:15`,
  end: `${date}T10:45`,
};
const HOUR = 74;

/** jsdom has no layout: each day column is 100 px wide and shows 24 hours. */
function layOut(days: readonly string[]) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const index = days.indexOf(this.getAttribute("aria-label") ?? "");
    if (this.getAttribute("role") !== "gridcell" || index === -1) return new DOMRect(0, 0, 0, 0);
    return new DOMRect(100 + index * 100, 0, 100, 24 * HOUR);
  });
}
const pointer = (target: Element, type: string, x: number, y: number) =>
  act(() => {
    fireEvent(
      type === "pointerdown" ? target : window,
      new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }),
    );
  });

test("wall-time helpers cross midnight and bars span days in lanes", () => {
  expect(wallAt("2026-10-22", 1470)).toBe("2026-10-23T00:30");
  expect(wallAt("2026-10-22", -30)).toBe("2026-10-21T23:30");
  expect(shiftWall("2026-10-31T23:45", 30)).toBe("2026-11-01T00:15");
  const week = ["2026-10-19", "2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23"];
  const bars = layoutDayBars(
    [
      { id: "long", title: "", start: "2026-10-18T00:00", end: "2026-10-22T00:00", allDay: true },
      { id: "one", title: "", start: "2026-10-19T00:00", end: "2026-10-20T00:00", allDay: true },
      { id: "late", title: "", start: "2026-10-22T09:00", end: "2026-10-22T10:00" },
    ],
    week,
  );
  expect(
    bars.map(({ event, startColumn, endColumn, lane, continuesBefore }) => [
      event.id,
      startColumn,
      endColumn,
      lane,
      continuesBefore,
    ]),
  ).toEqual([
    ["long", 0, 2, 0, true],
    ["one", 0, 0, 1, false],
    ["late", 3, 3, 0, false],
  ]);
  const hours = { days: [1, 2, 3, 4, 5], start: 540, end: 1080 };
  expect(offHours("2026-10-22", hours)).toEqual([
    [0, 540],
    [1080, 1440],
  ]);
  expect(offHours("2026-10-24", hours)).toEqual([[0, 1440]]);
});

test("day grid: keyboard slots and items, an hour from a click, now line and working-hours ruler", async () => {
  const user = userEvent.setup();
  const onEventClick = vi.fn();
  const onSelect = vi.fn();
  const onDayClick = vi.fn();
  render(
    <CalendarTimeGrid
      date={date}
      view="day"
      events={[meeting]}
      onEventClick={onEventClick}
      onSelect={onSelect}
      onDayClick={onDayClick}
      now={`${date}T09:20`}
      nowLabel="09:20 AM"
      workingHours={{ days: [4], start: 540, end: 1080 }}
      allDayLabel="All-Day (0)"
      scrollToMinute={8 * 60}
    />,
  );
  expect(screen.getAllByRole("button", { name: /^Create event 2026/ })).toHaveLength(48);
  const eventButton = screen.getByRole("button", {
    name: `Planning, ${meeting.start} to ${meeting.end}`,
  });
  expect(eventButton.style.top).toBe(`${9.25 * HOUR}px`);
  expect(eventButton.style.height).toBe(`${1.5 * HOUR}px`);
  eventButton.focus();
  await user.keyboard("{Enter}");
  expect(onEventClick).toHaveBeenCalledWith(meeting, eventButton);
  // A click takes the full hour it falls in, and says which slot was pressed.
  const last = screen.getByRole("button", { name: `Create event ${date}T23:30` });
  last.focus();
  await user.keyboard("{Enter}");
  expect(onSelect).toHaveBeenLastCalledWith(
    { allDay: false, start: `${date}T23:00`, end: "2026-10-23T00:00" },
    last,
  );
  const slot = screen.getByRole("button", { name: `Create event ${date}T11:30` });
  await user.click(slot);
  expect(onSelect).toHaveBeenLastCalledWith(
    { allDay: false, start: `${date}T11:00`, end: `${date}T12:00` },
    slot,
  );
  await user.click(screen.getByRole("button", { name: `Create all-day event ${date}` }));
  expect(onSelect).toHaveBeenLastCalledWith({ allDay: true, startDay: date, endDay: date });
  await user.click(screen.getByRole("button", { name: `Open day ${date}` }));
  expect(onDayClick).toHaveBeenCalledWith(date);
  expect(screen.getByRole("img", { name: `Current time ${date}T09:20` })).toBeTruthy();
  expect(screen.getByText("09:20 AM")).toBeTruthy();
  expect(screen.getByText("All-Day (0)")).toBeTruthy();
  expect(document.querySelectorAll("[data-off-hours]")).toHaveLength(0);
  const ruler = document.querySelector<HTMLElement>("[data-working-hours]");
  expect(ruler?.style.top).toBe(`${9 * HOUR}px`);
  expect(ruler?.style.height).toBe(`${9 * HOUR}px`);
  expect(document.querySelectorAll(".calendar-hour-tick")).toHaveLength(96);
  expect(document.querySelector(".calendar-time-scroll")?.scrollTop).toBe(8 * HOUR);
  expect(document.querySelector(".calendar-day-header")).toBeNull();
});

test("week grid draws all-day bars once across days and clips timed items at midnight", () => {
  const all: CalendarEvent = {
    id: "all",
    title: "Workshop",
    start: "2026-10-19T00:00",
    end: "2026-10-21T00:00",
    allDay: true,
  };
  render(
    <CalendarTimeGrid
      date={date}
      view="week"
      weekStartsOn={1}
      events={[all, { ...meeting, start: "2026-10-21T23:00", end: `${date}T01:00` }]}
    />,
  );
  expect(screen.getAllByRole("button", { name: /^Open day/ })).toHaveLength(7);
  expect(screen.getAllByRole("button", { name: /^Create event 2026/ })).toHaveLength(336);
  const bar = screen.getByRole("button", { name: /^Workshop,/ });
  expect(bar.style.width).toMatch(/^calc\(28\.57\d*% - 4px\)$/);
  const timed = screen.getAllByRole("button", { name: /^Planning,/ });
  expect(timed).toHaveLength(2);
  expect(timed.map((button) => button.style.height)).toEqual([`${HOUR}px`, `${HOUR}px`]);
  expect(screen.queryByRole("img")).toBeNull();
});

test("dragging selects a range across midnight, moves an item and resizes it", () => {
  const days = [
    "2026-10-19",
    "2026-10-20",
    "2026-10-21",
    "2026-10-22",
    "2026-10-23",
    "2026-10-24",
    "2026-10-25",
  ];
  layOut(days);
  const onSelect = vi.fn();
  const onMove = vi.fn();
  const onEventClick = vi.fn();
  render(
    <CalendarTimeGrid
      date={date}
      view="week"
      weekStartsOn={1}
      events={[meeting]}
      canResize={() => true}
      onSelect={onSelect}
      onMove={onMove}
      onEventClick={onEventClick}
    />,
  );
  // Thursday 22:00 to Friday 01:00: x 400 is Thursday, 500 Friday.
  const slot = screen.getByRole("button", { name: `Create event ${date}T22:00` });
  pointer(slot, "pointerdown", 410, 22 * HOUR + 2);
  pointer(slot, "pointermove", 450, 23 * HOUR);
  pointer(slot, "pointermove", 510, 1 * HOUR);
  pointer(slot, "pointerup", 510, 1 * HOUR);
  expect(onSelect).toHaveBeenLastCalledWith({
    allDay: false,
    start: `${date}T22:00`,
    end: "2026-10-23T01:00",
  });
  // The meeting (Thursday 09:15) to Saturday, two hours later.
  const item = screen.getByRole("button", { name: /^Planning,/ });
  pointer(item, "pointerdown", 420, 9.5 * HOUR);
  pointer(item, "pointermove", 520, 10 * HOUR);
  expect(screen.getByRole("button", { name: /^Planning,/ }).dataset.dragging).toBe("true");
  pointer(item, "pointermove", 620, 11.5 * HOUR);
  pointer(item, "pointerup", 620, 11.5 * HOUR);
  expect(onMove).toHaveBeenLastCalledWith(meeting, {
    kind: "time",
    start: "2026-10-24T11:15",
  });
  // Resizing by half an hour keeps the start.
  const handle = screen
    .getByRole("button", { name: /^Planning,/ })
    .querySelector("[data-resize-handle]") as Element;
  pointer(handle, "pointerdown", 420, 10.75 * HOUR);
  pointer(handle, "pointermove", 420, 11.25 * HOUR);
  pointer(handle, "pointerup", 420, 11.25 * HOUR);
  expect(onMove).toHaveBeenLastCalledWith(meeting, {
    kind: "time",
    start: meeting.start,
    end: `${date}T11:15`,
  });
  // A press without movement opens the item; Escape drops a drag.
  const again = screen.getByRole("button", { name: /^Planning,/ });
  pointer(again, "pointerdown", 420, 9.5 * HOUR);
  pointer(again, "pointerup", 420, 9.5 * HOUR);
  expect(onEventClick).toHaveBeenCalledTimes(1);
  pointer(again, "pointerdown", 420, 9.5 * HOUR);
  pointer(again, "pointermove", 520, 12 * HOUR);
  act(() => {
    fireEvent.keyDown(window, { key: "Escape" });
  });
  pointer(again, "pointerup", 520, 12 * HOUR);
  expect(onMove).toHaveBeenCalledTimes(2);
});

test("month: six weeks, spanning bars, +N more, all-day pick and day moves", async () => {
  const user = userEvent.setup();
  const onDayClick = vi.fn();
  const onEventClick = vi.fn();
  const onSelect = vi.fn();
  const onMoreClick = vi.fn();
  const onMove = vi.fn();
  const trip: CalendarEvent = {
    id: "trip",
    title: "Trip",
    start: "2026-10-21T00:00",
    end: "2026-10-24T00:00",
    allDay: true,
  };
  render(
    <CalendarMonthGrid
      date={date}
      weekStartsOn={1}
      today={date}
      events={[
        meeting,
        { ...meeting, id: "two", title: "Review" },
        { ...meeting, id: "three", title: "Retro" },
        trip,
      ]}
      maxVisibleEvents={2}
      onDayClick={onDayClick}
      onEventClick={onEventClick}
      onSelect={onSelect}
      onMoreClick={onMoreClick}
      onMove={onMove}
    />,
  );
  expect(screen.getAllByRole("row")).toHaveLength(6);
  expect(screen.getAllByRole("gridcell", { name: /^\d{4}-\d{2}-\d{2}$/ })).toHaveLength(35);
  // The bars of a week sit in one more cell of that week's row.
  expect(screen.getAllByRole("gridcell", { name: "Events of the week" })).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: /^Trip,/ })).toHaveLength(1);
  const cell = within(screen.getByRole("gridcell", { name: date }));
  const moreButton = cell.getByRole("button", { name: `2 more events on ${date}` });
  await user.click(moreButton);
  expect(onMoreClick).toHaveBeenCalledWith(date, expect.any(HTMLElement));
  expect(cell.getByText("2 More")).toBeTruthy();
  expect(moreButton.className).toContain("calendar-month-more");
  expect(moreButton.className).toContain("items-center");
  expect(moreButton.querySelector("svg")).toBeTruthy();
  const trigger = screen.getByRole("button", { name: /^Trip,/ });
  expect(trigger.className).toContain("calendar-month-item");
  expect(trigger.style.height).toBe("var(--size-calendar-month-entry-height)");
  trigger.focus();
  await user.keyboard("{Enter}");
  expect(onEventClick).toHaveBeenCalledWith(trip, trigger);
  await user.click(screen.getByRole("button", { name: "Create event 2026-10-23" }));
  expect(onSelect).toHaveBeenCalledWith({
    allDay: true,
    startDay: "2026-10-23",
    endDay: "2026-10-23",
  });
  await user.click(screen.getByRole("button", { name: "Open day 2026-10-23" }));
  expect(onDayClick).toHaveBeenCalledWith("2026-10-23");
  const outsideCell = screen.getByRole("gridcell", { name: "2026-09-28" });
  expect(outsideCell.getAttribute("data-outside-month")).toBe("true");
  expect(outsideCell.className).not.toContain("bg-bg");
  expect(screen.getByRole("gridcell", { name: date }).dataset.today).toBe("true");
  expect(cell.getByRole("button", { name: `Open day ${date}` }).className).toContain(
    "calendar-month-today",
  );
  // Rows are 700 px wide (100 px a day) and 100 px high; the 22nd is row 3, column 3.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const rows = screen.getAllByRole("row").slice(1);
    const row = rows.indexOf(this);
    return row === -1 ? new DOMRect(0, 0, 0, 0) : new DOMRect(0, row * 100, 700, 100);
  });
  pointer(trigger, "pointerdown", 250, 350);
  pointer(trigger, "pointermove", 450, 350);
  pointer(trigger, "pointerup", 450, 450);
  expect(onMove).toHaveBeenCalledWith(trip, { kind: "days", days: 9 });
  const empty = screen.getByRole("gridcell", { name: "2026-10-05" });
  pointer(empty, "pointerdown", 50, 150);
  pointer(empty, "pointermove", 250, 150);
  pointer(empty, "pointerup", 250, 150);
  expect(onSelect).toHaveBeenLastCalledWith({
    allDay: true,
    startDay: "2026-10-05",
    endDay: "2026-10-07",
  });
});

test("an empty day still offers slots and shows no items or now line", () => {
  render(<CalendarTimeGrid date={date} view="day" events={[]} />);
  expect(screen.getAllByRole("button", { name: /^Create event 2026/ })).toHaveLength(48);
  expect(screen.queryByRole("img")).toBeNull();
});

/** ARIA allows only cells and headers in a row; generic wrappers in between do not count. */
function strayRowContent(root: HTMLElement) {
  const cellRoles = ["gridcell", "columnheader", "rowheader"];
  return [...root.querySelectorAll("button")].filter(
    (button) =>
      !cellRoles.some(
        (role) => button.closest(`[role="${role}"], [role="row"]`)?.getAttribute("role") === role,
      ),
  );
}

test.each(["week", "month"] as const)("keeps every item of the %s grid inside a cell", (view) => {
  const events = [
    {
      id: "a",
      title: "All day item",
      start: "2026-10-05T00:00",
      end: "2026-10-05T23:59",
      allDay: true,
    },
  ];
  const { container } = render(
    view === "month" ? (
      <CalendarMonthGrid date="2026-10-05" events={events} />
    ) : (
      <CalendarTimeGrid date="2026-10-05" view="week" events={events} />
    ),
  );
  expect(screen.getByRole("button", { name: /All day item/ })).toBeTruthy();
  expect(strayRowContent(container)).toEqual([]);
});
