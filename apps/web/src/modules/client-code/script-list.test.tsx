import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { ScriptList } from "./script-list";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({
  deleteScript: vi.fn(),
  loadScriptFields: vi.fn(),
  saveScript: vi.fn(),
  setClientCodeEnabled: vi.fn(),
  setScriptActive: vi.fn(),
}));
afterEach(cleanup);

it("opens the script dialog from the Turkish start page and keeps the master switch", async () => {
  render(
    <LanguageProvider language="tr">
      <ScriptList orgSlug="test-org" scripts={[]} users={[]} enabled />
    </LanguageProvider>,
  );
  expect(screen.getByRole("link", { name: "İstemci Komut Dosyası" })).toHaveProperty(
    "ariaCurrent",
    "page",
  );
  expect(screen.getByRole("link", { name: "Statik Kaynaklar" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "İstemci Komut Dosyası" })).toBeTruthy();
  expect(
    screen.getByRole("switch", { name: "Komut dosyalarını ve pencere öğelerini çalıştır" }),
  ).toHaveProperty("checked", true);
  expect(screen.queryByRole("table")).toBeNull();
  const user = userEvent.setup();
  const create = screen.getByRole("button", { name: "Yeni Komut Dosyası Oluştur" });
  create.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("dialog", { name: "Yeni Komut Dosyası Oluştur" })).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
});
