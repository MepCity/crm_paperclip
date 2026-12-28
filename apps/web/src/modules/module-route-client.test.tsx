import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { PageTitleContext } from "@/components/shell/page-title";
import { LanguageProvider } from "@/i18n/client-provider";
import { PermissionsProvider } from "@/lib/access";
import { ModuleRouteClient, type ModuleRouteKind } from "./module-route-client";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// Reads the lead; covered with real records in leads/lead-convert-choices.test.tsx.
vi.mock("./leads/converted-lead-gate", () => ({
  ConvertedLeadGate: ({ leadId, children }: { leadId: string; children: ReactNode }) => (
    <div data-testid="lead-gate">
      {leadId}
      {children}
    </div>
  ),
}));

afterEach(cleanup);

const all = { view: true, create: true, edit: true, convert: true, merge: true, print: true };
const tools = { tags: true, manageViews: true };
function show(
  kind: ModuleRouteKind,
  {
    module = "Contacts",
    flags = {},
    allowed = {},
  }: { module?: string; flags?: object; allowed?: object } = {},
) {
  const permissions = {
    modules: { [module]: { ...all, ...flags } },
    tools: { ...tools, ...allowed },
  };
  render(
    <PermissionsProvider permissions={permissions as never}>
      <ModuleRouteClient module={module} kind={kind} orgSlug="org" recordId="7">
        <p>page</p>
      </ModuleRouteClient>
    </PermissionsProvider>,
  );
  return screen.queryByText("page") !== null;
}

test.each<[ModuleRouteKind, object, object]>([
  ["list", { view: false }, {}],
  ["detail", { view: false }, {}],
  ["create", { create: false }, {}],
  ["clone", { create: false }, {}],
  ["edit", { edit: false }, {}],
  ["merge", { merge: false }, {}],
  ["print-list", { print: false }, {}],
  ["tags", {}, { tags: false }],
  ["view-create", {}, { manageViews: false }],
  ["split-edit", {}, { manageViews: false }],
])("%s stays shut without its right", (kind, flags, allowed) => {
  expect(show(kind, { flags, allowed })).toBe(false);
  cleanup();
  expect(show(kind)).toBe(true);
});

test("only the pages of one lead ask where a converted lead went", () => {
  show("detail", { module: "Leads" });
  expect(screen.getByTestId("lead-gate").textContent).toBe("7page");
  cleanup();
  show("merge", { module: "Leads" });
  expect(screen.queryByTestId("lead-gate")).toBeNull();
  cleanup();
  show("detail");
  expect(screen.queryByTestId("lead-gate")).toBeNull();
});

test.each([{}, { CustomModule4: { view: false } }])(
  "a denied custom module uses the neutral Turkish title",
  (modules) => {
    const title = vi.fn();
    const permissions = { modules, tools };
    render(
      <LanguageProvider language="tr">
        <PageTitleContext.Provider value={title}>
          <PermissionsProvider permissions={permissions as never}>
            <ModuleRouteClient
              module="CustomModule4"
              kind="list"
              orgSlug="org"
              title="CustomModule4s"
            >
              <p>Records</p>
            </ModuleRouteClient>
          </PermissionsProvider>
        </PageTitleContext.Provider>
      </LanguageProvider>,
    );
    const denied = screen.getByRole("heading", { level: 1 });
    expect(title.mock.calls).toEqual([[denied.textContent]]);
    expect(denied.textContent).toBe("Erişim reddedildi");
  },
);
