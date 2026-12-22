import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { RelatedRecordsListError } from "./related-records-list-error";
import { TimelineSurface } from "./timeline/timeline-surface";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

test("renders detail card states and timeline landmarks in Turkish", () => {
  render(
    <LanguageProvider language="tr">
      <RelatedRecordsListError />
      <TimelineSurface activeSubtabId="history" subtabs={[{ id: "history", label: "History" }]}>
        <span />
      </TimelineSurface>
    </LanguageProvider>,
  );
  expect(screen.getByText("Kayıtlar yüklenemedi.")).toBeTruthy();
  expect(screen.getByRole("tablist", { name: "Zaman çizelgesi bölümleri" })).toBeTruthy();
});
