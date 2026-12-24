import type { DeletePreview } from "@crm/core/records";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { DeleteNote } from "./delete-note";

const state = vi.hoisted(() => ({
  language: "en" as "tr" | "en",
  preview: undefined as DeletePreview | undefined,
}));
vi.mock("@/lib/api/client/hooks", () => ({ useDeletePreview: () => ({ data: state.preview }) }));
vi.mock("@/i18n/client-provider", async (original) => {
  const { translator } = await import("@/i18n/catalogs");
  return {
    ...(await original<typeof import("@/i18n/client-provider")>()),
    useUiLanguage: () => state.language,
    useModuleNames: () => null,
    useUiTranslations: () => translator(state.language),
  };
});
afterEach(() => {
  cleanup();
  state.preview = undefined;
});

test.each([
  [
    "en",
    "Accounts",
    "Note: related records will also be deleted: Activities, Contacts, Deals, Quotes, Sales Orders, Invoices, Cases, Notes, Attachments, Campaign Members, Contact Roles.",
  ],
  ["tr", "Vendors", "Not: İlişkili kayıtlar da silinecek: Aktiviteler, Notlar, Eklentiler."],
  [
    "en",
    "Contacts",
    "Note: related records will also be deleted: Activities, Notes, Attachments, Campaign Members, Contact Roles.",
  ],
  ["en", "Calls", "Note: related records will also be deleted: Notes, Attachments."],
] as const)("%s: %s names what is deleted with it", (language, module, text) => {
  state.language = language;
  render(<DeleteNote module={module} ids={["1"]} />);
  expect(screen.getByText(text)).toBeTruthy();
});

test("says nothing for a module without such records", () => {
  render(<DeleteNote module="Campaign_Members" ids={["1"]} />);
  expect(screen.queryByText(/deleted/)).toBeNull();
});

test("counts what these records have, or says why they cannot be deleted", () => {
  state.language = "tr";
  state.preview = {
    related: [
      { module: "Contacts", count: 2 },
      { module: "Notes", count: 1 },
    ],
  };
  const { unmount } = render(<DeleteNote module="Accounts" ids={["1"]} />);
  expect(screen.getByText(/^Şu anda silinecekler: .+ \(2\), Notlar \(1\)\.$/)).toBeTruthy();
  unmount();
  state.preview = {
    related: [],
    refusal: { key: "relatedLocked", text: "", values: { name: "Demir" } },
  };
  render(<DeleteNote module="Accounts" ids={["1"]} />);
  expect(screen.getByRole("status").textContent).toBe(
    'Birlikte silinecek ilişkili kayıt "Demir" kilitli.',
  );
});
