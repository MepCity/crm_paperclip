import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { ModuleListEmptyState } from "./module-list-empty-state";

afterEach(cleanup);

describe("ModuleListEmptyState", () => {
  it("draws heading, text and the Create and Import actions", () => {
    const onCreate = vi.fn();
    const onImport = vi.fn();
    render(
      <ModuleListEmptyState
        heading="Manage customer quotes"
        text="About quotes."
        onCreate={onCreate}
        onImport={onImport}
      />,
    );
    expect(screen.getByRole("heading", { name: "Manage customer quotes" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(onCreate).toHaveBeenCalledOnce();
    expect(onImport).toHaveBeenCalledOnce();
  });

  it("illustrates three features while keeping action permissions", () => {
    render(<ModuleListEmptyState heading="Records" />);
    const features = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(features).toHaveLength(3);
    for (const feature of features) {
      expect(within(feature).getByRole("heading", { level: 3 })).toBeTruthy();
      expect(feature.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    }
    expect(screen.queryByRole("button")).toBeNull();
  });
});
