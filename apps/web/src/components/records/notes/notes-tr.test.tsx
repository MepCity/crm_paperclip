import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { NoteColorPicker } from "./note-color-picker";
import { NoteFormatToolbar } from "./note-format-toolbar";
import { NoteLinkPopover } from "./note-link-popover";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

test("renders the note formatting controls in Turkish", () => {
  render(
    <LanguageProvider language="tr">
      <NoteFormatToolbar
        onCommand={vi.fn()}
        colorPicker={NoteColorPicker}
        linkPopover={NoteLinkPopover}
      />
      <NoteLinkPopover onInsert={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>,
  );
  expect(screen.getByRole("toolbar", { name: "Biçimlendirme" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Kalın (Cmd+B)" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Ekle" })).toBeTruthy();
});
