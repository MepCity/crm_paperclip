import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import type { AdsTreeResponse } from "./api";
import { LocalAdsManager } from "./local-ads-manager";

const tree = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./api", () => ({ fetchAdsTree: tree }));

it.each([
  // 2 October 00:30 in Istanbul, still the 1st by UTC and in Los Angeles.
  ["Europe/Istanbul", "2026-10-01T21:30:00.000Z", "2026-10-02"],
  ["America/Los_Angeles", "2026-10-02T06:30:00.000Z", "2026-10-01"],
  ["Pacific/Auckland", "2026-09-26T12:30:00.000Z", "2026-09-27"],
])("shows the day a campaign was made in %s", async (timeZone, createdAt, day) => {
  const campaign = { id: "c1", organizationId: "o", name: "Autumn", status: "active" as const };
  tree.mockResolvedValue({
    ...{ groups: [], keywords: [], items: [] },
    campaigns: [{ ...campaign, createdAt, updatedAt: createdAt }],
  } satisfies Omit<AdsTreeResponse, "settings">);
  render(
    <LanguageProvider language="en">
      <FormatProvider format={{ ...DEFAULT_FORMAT, timeZone }}>
        <LocalAdsManager orgSlug="acme" />
      </FormatProvider>
    </LanguageProvider>,
  );
  expect(await screen.findByText(day)).toBeTruthy();
});
