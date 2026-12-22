import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { DedupConfirmDialog, DedupProgressDialog } from "./dedup-dialogs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

test("renders the deduplication dialogs in Turkish", () => {
  render(
    <LanguageProvider language="tr">
      <DedupConfirmDialog pluralLabel="Kişiler" onCancel={vi.fn()} onProceed={vi.fn()} />
    </LanguageProvider>,
  );
  expect(screen.getByText("Kişiler Tekrarlananları Bul ve Düzelt")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Evet, devam et" })).toBeTruthy();
  cleanup();
  render(
    <LanguageProvider language="tr">
      <DedupProgressDialog onDismiss={vi.fn()} />
    </LanguageProvider>,
  );
  expect(screen.getByRole("button", { name: "Tamam" })).toBeTruthy();
});
