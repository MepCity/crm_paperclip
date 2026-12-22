import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { AttachLinkDialog } from "./attach-link-dialog";
import { CloudDrivesDialog } from "./cloud-drives-dialog";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

test("renders the attach dialogs in Turkish", () => {
  render(
    <LanguageProvider language="tr">
      <AttachLinkDialog open onClose={vi.fn()} onAttach={vi.fn()} />
    </LanguageProvider>,
  );
  expect(screen.getByText("Bağlantıdan Ekle")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Ekle" })).toBeTruthy();
  cleanup();
  render(
    <LanguageProvider language="tr">
      <CloudDrivesDialog open onClose={vi.fn()} />
    </LanguageProvider>,
  );
  expect(screen.getByText("Google Drive hesabınız bağlı değil.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Kullanım koşullarını" })).toBeTruthy();
});
