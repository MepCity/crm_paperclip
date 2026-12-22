import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { PrintToolbar } from "@/components/records/print/print-toolbar";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { RecycleBin } from "./recycle-bin";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), back: vi.fn() }) }));
afterEach(cleanup);

test("renders recycle bin types and the print toolbar in Turkish", () => {
  render(
    <LanguageProvider language="tr">
      <RecycleBin
        rows={[
          { id: "1", name: "Sample", type: "Leads", deletedBy: "User", deletedTime: "x" },
          { id: "2", name: "Note", type: "Notes", deletedBy: "User", deletedTime: "y" },
        ]}
        onRestore={vi.fn()}
        onDelete={vi.fn()}
        onEmpty={vi.fn()}
      />
      <PrintToolbar title="T" moduleLabel="M" />
    </LanguageProvider>,
  );
  expect(screen.getByText("Müşteri Adayları")).toBeTruthy();
  expect(screen.getByText("Notlar")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Yazdır" })).toBeTruthy();
});

test("names the Turkish row checkbox around the record name, which the row shows once", () => {
  render(
    <LanguageProvider language="tr">
      <RecycleBin
        rows={[{ id: "1", name: "Demir", type: "Leads", deletedBy: "User", deletedTime: "x" }]}
        onRestore={vi.fn()}
        onDelete={vi.fn()}
        onEmpty={vi.fn()}
      />
    </LanguageProvider>,
  );
  const row = screen.getByRole("checkbox", { name: "Demir öğesini seç" }).closest("tr");
  expect(row?.textContent?.split("Demir").length).toBe(2);
});
