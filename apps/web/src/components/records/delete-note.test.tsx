import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { DeleteNote } from "./delete-note";

const state = vi.hoisted(() => ({ language: "en" as "tr" | "en" }));
vi.mock("@/i18n/client-provider", async (original) => {
  const { translator } = await import("@/i18n/catalogs");
  return {
    ...(await original<typeof import("@/i18n/client-provider")>()),
    useUiLanguage: () => state.language,
    useModuleNames: () => null,
    useUiTranslations: () => translator(state.language),
  };
});
afterEach(cleanup);

test.each([
  ["en", "Accounts", "Note: related records will also be deleted: Activities, Notes, Attachments."],
  ["tr", "Accounts", "Not: İlişkili kayıtlar da silinecek: Aktiviteler, Notlar, Eklentiler."],
  [
    "en",
    "Contacts",
    "Note: related records will also be deleted: Activities, Notes, Attachments, Campaign Members, Contact Roles.",
  ],
  ["en", "Calls", "Note: related records will also be deleted: Notes."],
] as const)("%s: %s names what is deleted with it", (language, module, text) => {
  state.language = language;
  render(<DeleteNote module={module} />);
  expect(screen.getByText(text)).toBeTruthy();
});

test("says nothing for a module without such records", () => {
  render(<DeleteNote module="Campaign_Members" />);
  expect(screen.queryByText(/deleted/)).toBeNull();
});
