import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { CoordinatesInput } from "./composite-inputs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

test("renders coordinate defaults in Turkish", () => {
  render(
    <LanguageProvider language="tr">
      <CoordinatesInput
        id="c"
        label="Koordinatlar"
        latitude={null}
        longitude={null}
        onChange={vi.fn()}
      />
    </LanguageProvider>,
  );
  expect(screen.getByRole("button", { name: "Tümünü Temizle" })).toBeTruthy();
  expect(screen.getByPlaceholderText("Enlem")).toBeTruthy();
});
