import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ExportLauncher } from "./export-launcher";

const state = vi.hoisted(() => ({ language: "tr" as "tr" | "en" }));
vi.mock("@/i18n/client-provider", async () => {
  const { translator } = await import("@/i18n/catalogs");
  return {
    useUiLanguage: () => state.language,
    useModuleNames: () => null,
    useNameTranslations: () => null,
    useUiTranslations: () => translator(state.language),
  };
});
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@/lib/api/client/provider", () => ({ useOrgSlug: () => "synthetic" }));
vi.mock("@/lib/api/client/hooks", () => ({
  useTransferClient: () => ({}),
  useModule: () => ({ data: { pluralLabel: "Accounts", fields: [] } }),
  useViews: () => ({
    data: [
      { id: "all", name: "All Accounts", systemDefined: true, isDefault: true },
      { id: "mine", name: "Mine", systemDefined: false, isDefault: false },
    ],
  }),
}));
vi.mock("./export/export-dialog", () => ({
  ExportDialog: ({
    moduleLabel,
    views,
    defaultViewId,
  }: {
    moduleLabel: string;
    views: { name: string }[];
    defaultViewId?: string;
  }) => (
    <div data-testid="dialog" data-view={defaultViewId}>
      <span>{moduleLabel}</span>
      <span>{views[0]?.name}</span>
    </div>
  ),
}));
afterEach(cleanup);
test.each([
  ["tr", "Firmalar"],
  ["en", "Accounts"],
] as const)("export dialog module label follows %s", (language, label) => {
  state.language = language;
  render(<ExportLauncher module="Accounts" moduleLabel="Accounts" open onOpenChange={() => {}} />);
  expect(screen.getByText(label)).toBeTruthy();
  expect(screen.getByText(language === "tr" ? "Tüm Firmalar" : "All Accounts")).toBeTruthy();
});

test.each([
  ["mine", "mine"],
  ["deleted-view", "all"],
  [undefined, "all"],
])("a view %s starts with %s", (viewId, expected) => {
  render(
    <ExportLauncher
      module="Accounts"
      moduleLabel="Accounts"
      viewId={viewId}
      open
      onOpenChange={() => {}}
    />,
  );
  expect(screen.getByTestId("dialog").dataset.view).toBe(expected);
});
