import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { DealsSalesSummary } from "./deals-sales-summary";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

test("renders label: value lines with NA for empty values", () => {
  const record = {
    id: "1",
    fields: { Sales_Cycle_Duration: 1 },
  } as unknown as Parameters<typeof DealsSalesSummary>[0]["record"];
  render(<DealsSalesSummary record={record} />);
  expect(screen.getByText("Lead Conversion Time: NA")).toBeTruthy();
  expect(screen.getByText("Sales Cycle Duration: 1 day(s)")).toBeTruthy();
  cleanup();
  render(
    <LanguageProvider language="tr">
      <DealsSalesSummary record={record} />
    </LanguageProvider>,
  );
  expect(screen.getByText("Satış Döngüsü Süresi: 1 gün")).toBeTruthy();
});
