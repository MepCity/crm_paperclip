import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { ModuleListClient } from "./module-list-client";
import type { ModuleScreenDefinition } from "./types";

const hooks = vi.hoisted(() => ({ useModule: vi.fn(), useUsers: vi.fn(), useViews: vi.fn() }));
vi.mock("@/lib/api/client/hooks", () => hooks);
vi.mock("@/components/records/list/module-list-screen", () => ({
  ModuleListScreen: ({ config }: { config: { title: string; module?: string } }) => (
    <h1>{`${config.title} list (${config.module})`}</h1>
  ),
}));

const definition = {
  apiName: "Contacts",
  tab: "contacts",
  list: { title: "Contacts", linkField: "Full_Name" },
  buildFilterGroups: () => [],
  detail: { inlineEditable: () => true },
} as unknown as ModuleScreenDefinition;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ModuleListClient", () => {
  it("renders a list skeleton while metadata loads", () => {
    hooks.useModule.mockReturnValue({ isLoading: true, isError: false, data: undefined });
    hooks.useUsers.mockReturnValue({ isLoading: true, isError: false, data: undefined });
    const { container } = render(<ModuleListClient orgSlug="org" definition={definition} />);
    expect(screen.queryByRole("heading")).toBeNull();
    expect(container.querySelector(".module-list-page[data-list-skeleton]")).toBeTruthy();
    expect(container.querySelectorAll('[data-part="skeleton-row"]').length).toBeGreaterThanOrEqual(
      8,
    );
    // Asked together with the fields, not after them.
    expect(hooks.useViews).toHaveBeenCalledWith("Contacts");
  });

  it("renders the list screen once metadata and users are loaded", () => {
    hooks.useModule.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { fields: [{ apiName: "Full_Name" }] },
    });
    hooks.useUsers.mockReturnValue({ isLoading: false, isError: false, data: [] });
    render(<ModuleListClient orgSlug="org" definition={definition} />);
    expect(screen.getByRole("heading", { name: "Contacts list (Contacts)" })).toBeTruthy();
  });
});
