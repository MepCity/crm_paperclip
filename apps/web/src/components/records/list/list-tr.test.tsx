import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { FilterEditor, initialFilterDraft } from "./filter-editor";
import { ViewTypeSwitcher } from "./view-type-switcher";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

test("renders list presentation tiles and filter operators in Turkish", () => {
  const editor = { fieldType: "text" as const };
  render(
    <LanguageProvider language="tr">
      <ViewTypeSwitcher />
      <FilterEditor
        label="Şirket"
        editor={editor}
        draft={initialFilterDraft(editor)}
        onChange={vi.fn()}
      />
    </LanguageProvider>,
  );
  expect(screen.getByRole("button", { name: "Liste görünümü" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Diğer görünümler" })).toBeTruthy();
  expect(screen.getAllByText("içerir").length).toBeGreaterThan(0);
  expect(screen.getByRole("textbox", { name: "Şirket değeri" })).toBeTruthy();
});
