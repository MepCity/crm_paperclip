// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { EnrollCadenceDialog } from "./enroll-cadence-dialog";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./api", () => ({
  fetchCadences: vi.fn(async () => []),
  enrollRecord: vi.fn(),
  enrollRecords: vi.fn(),
}));

afterEach(cleanup);

function renderDialog(language: "en" | "tr", recordIds: string[]) {
  return render(
    <LanguageProvider language={language}>
      <QueryClientProvider client={new QueryClient()}>
        <EnrollCadenceDialog
          isOpen
          onOpenChange={() => {}}
          orgSlug="demo"
          module="Leads"
          recordIds={recordIds}
        />
      </QueryClientProvider>
    </LanguageProvider>,
  );
}

describe("EnrollCadenceDialog", () => {
  it("keeps the English wording", async () => {
    renderDialog("en", ["a"]);
    expect(screen.getByText("Enroll 1 Lead into an active cadence.")).toBeDefined();
    expect(await screen.findByText("No active cadences available for Leads.")).toBeDefined();
  });

  it("renders in Turkish", async () => {
    renderDialog("tr", ["a", "b"]);
    expect(screen.getByRole("heading", { name: "Cadence’e Kaydet" })).toBeDefined();
    expect(screen.getByRole("button", { name: "İptal" })).toBeDefined();
  });
});
