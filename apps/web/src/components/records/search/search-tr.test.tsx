import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { NotesSearchCard } from "./advanced-search-card";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

test("renders the notes search card in Turkish", () => {
  render(
    <LanguageProvider language="tr">
      <NotesSearchCard />
    </LanguageProvider>,
  );
  expect(screen.getByRole("region", { name: "Notlar arama sonuçları" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Not Sahibi" })).toBeTruthy();
});
