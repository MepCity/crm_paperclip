import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ListSkeleton } from "./list-skeleton";

afterEach(cleanup);

describe("ListSkeleton", () => {
  it("renders toolbar, head row and 6-column skeleton rows inside the white table card", () => {
    const { container } = render(<ListSkeleton />);
    const root = container.querySelector(".module-list-page[aria-hidden=true][data-list-skeleton]");
    expect(root).toBeTruthy();

    const toolbar = container.querySelector('[data-part="skeleton-toolbar"]');
    expect(toolbar?.querySelectorAll(".crm-skeleton").length).toBeGreaterThanOrEqual(4);

    const card = container.querySelector('[data-part="card"]');
    expect(card?.className).toContain("bg-surface");

    const head = container.querySelector('[data-part="skeleton-head"]');
    expect(head?.querySelectorAll(".crm-skeleton")).toHaveLength(6);

    const rows = container.querySelectorAll('[data-part="skeleton-row"]');
    expect(rows.length).toBeGreaterThanOrEqual(8);
    for (const row of rows) {
      expect(row.className).toContain("h-(--size-list-skeleton-row-pitch)");
      const bars = row.querySelectorAll(".crm-skeleton");
      expect(bars).toHaveLength(6);
      for (const bar of bars) {
        expect(bar.className).toContain("h-(--size-list-skeleton-bar)");
        expect(bar.className).toContain("rounded-full");
        expect(bar.className).toContain("bg-(--color-list-skeleton-bar)");
      }
    }
  });
});
