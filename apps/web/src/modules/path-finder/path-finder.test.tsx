import { READY_PATH_FINDER } from "@crm/core/path-finder/model";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { PathFinderList } from "./path-finder-list";
import { PathFinderOverview } from "./path-finder-overview";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(cleanup);
const finder = {
  ...READY_PATH_FINDER,
  id: "f1",
  status: "draft" as const,
  updatedAt: "2026-12-24T09:00:00.000Z",
};

it("lists the ready draft with links to both pages", () => {
  render(
    <LanguageProvider language="tr">
      <PathFinderList orgSlug="acme" finders={[finder]} />
    </LanguageProvider>,
  );
  const row = screen.getByRole("row", { name: /Default Path Finder/ });
  expect(within(row).getByText("Taslak")).toBeTruthy();
  expect(within(row).getByRole("link").getAttribute("href")).toBe(
    "/crm/acme/settings/commandcenter/path-finder/f1",
  );
  expect(screen.getByRole("link", { name: "Yolculuk Oluşturucu" }).getAttribute("href")).toBe(
    "/crm/acme/settings/commandcenter/journey-builder",
  );
});

it("shows what each stage listens to and narrows to one stage", async () => {
  render(<PathFinderOverview orgSlug="acme" finder={finder} fields={{}} />);
  expect(screen.getByRole("link", { name: "Back" })).toBeTruthy();
  // There is no way to delete one yet, so nothing offers it.
  expect(screen.queryByRole("button", { name: /more actions/i })).toBeNull();
  const row = screen.getByRole("row", { name: /^Lead Contacted / });
  expect(row.textContent).toContain("Record created");
  expect(row.textContent).toContain("( 1 OR 2 )");
  // Its other touchpoint has a row of its own.
  expect(row.nextElementSibling?.textContent).toMatch(/^ORRecord edited/);
  expect(row.textContent).toContain("Lead_Status EQUALS Contacted");
  await userEvent.click(screen.getByRole("button", { name: /All Stages/ }));
  await userEvent.click(screen.getByRole("option", { name: "Email Sent" }));
  expect(screen.getAllByRole("row")).toHaveLength(2);
});
