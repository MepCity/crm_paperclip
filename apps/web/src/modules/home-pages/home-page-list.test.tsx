import type { HomePage } from "@crm/core/home-pages/model";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { setHomePageEnabled } from "./actions";
import { HomePageList } from "./home-page-list";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({
  deleteHomePage: vi.fn(),
  saveHomePage: vi.fn(),
  setHomePageEnabled: vi.fn(async () => ({ status: "success" })),
}));
afterEach(cleanup);

it("shows the Turkish table headings and changes status through the existing action", async () => {
  const page: HomePage = {
    id: "test-page",
    name: "Ekip Sayfası",
    description: "",
    components: [],
    subjects: [],
    enabled: true,
    revision: 1,
    createdBy: null,
    createdAt: null,
    updatedBy: null,
    updatedAt: null,
  };
  render(
    <LanguageProvider language="tr">
      <HomePageList
        orgSlug="test-org"
        pages={[page]}
        choices={{ user: [], role: [], group: [], profile: [] }}
      />
    </LanguageProvider>,
  );

  const table = within(screen.getByRole("table"));
  for (const name of [
    "Adı",
    "Açıklama",
    "Neyle Paylaşıldığı",
    "Oluşturuldu",
    "Son Düzenleme",
    "Durum",
  ]) {
    expect(table.getByRole("columnheader", { name })).toBeTruthy();
  }
  await userEvent.click(table.getByRole("switch", { name: "Ekip Sayfası açık" }));
  expect(setHomePageEnabled).toHaveBeenCalledWith("test-org", "test-page", false);
});
