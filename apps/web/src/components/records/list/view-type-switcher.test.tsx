import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { BUILT_PRESENTATIONS } from "../presentations/presentation";
import { ViewTypeSwitcher } from "./view-type-switcher";

afterEach(cleanup);

const TILES = {
  table: "List presentation",
  board: "Kanban presentation",
  sheet: "Sheet presentation",
  chart: "Chart presentation",
  timeline: "Timeline presentation",
  split: "Split presentation",
} as const;
const names = () =>
  screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"));

test("offers the six presentations and the overflow control in the measured order", () => {
  render(<ViewTypeSwitcher />);
  expect(names()).toEqual([...Object.values(TILES), "More presentations"]);
});

test("offers only what the module has, in the same order", () => {
  render(<ViewTypeSwitcher offered={["split", "chart", "table"]} />);
  expect(names()).toEqual([TILES.table, TILES.chart, TILES.split, "More presentations"]);
});

test("a tile reports its presentation, the pressed one does nothing", async () => {
  const user = userEvent.setup();
  for (const id of BUILT_PRESENTATIONS) {
    const onChange = vi.fn();
    render(
      <ViewTypeSwitcher
        presentation={id === "table" ? "board" : "table"}
        onPresentationChange={onChange}
      />,
    );
    await user.click(screen.getByRole("button", { name: TILES[id] }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(id);
    cleanup();
    render(<ViewTypeSwitcher presentation={id} onPresentationChange={onChange} />);
    const tile = screen.getByRole("button", { name: TILES[id] });
    expect(tile.getAttribute("aria-pressed")).toBe("true");
    await user.click(tile);
    expect(onChange).toHaveBeenCalledTimes(1);
    cleanup();
  }
});

test("the overflow control says why it is unavailable by hover and to screen readers", () => {
  render(<ViewTypeSwitcher />);
  const more = screen.getByRole("button", { name: "More presentations" });
  expect(more.getAttribute("aria-disabled")).toBe("true");
  expect(more.getAttribute("title")).toBe("Not available in this CRM yet.");
  expect(more.getAttribute("aria-description")).toBe("Not available in this CRM yet.");
});
