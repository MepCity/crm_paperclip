import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { RuleScores } from "../detail/rule-scores";
import { OwnerThresholdNotice } from "./owner-threshold-notice";

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock("@/lib/api/client/fetch", async (original) => ({
  ...(await original<object>()),
  apiFetch,
}));
vi.mock("@/lib/api/client/provider", async (original) => ({
  ...(await original<object>()),
  useOrgSlug: () => "acme",
}));

afterEach(cleanup);
beforeEach(() => apiFetch.mockReset());
const show = (node: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);
const permit = (allow: boolean, remaining: number | null) =>
  apiFetch.mockResolvedValue({
    permit_threshold: { allow, reason: "limit_reached", remaining_allow_count: remaining },
  });
const users = [{ id: "ada", name: "Ada" }];

it("warns about a person who is at the threshold", async () => {
  permit(false, 0);
  show(<OwnerThresholdNotice module="Leads" ownerId="ada" recordId="7" users={users} />);
  expect((await screen.findByRole("status")).textContent).toContain(
    "Ada has reached the assignment threshold for Leads. The record is still given to them.",
  );
  expect(apiFetch.mock.calls[0]?.[1]).toBe(
    "/crm/v2.1/Leads/7/actions/permit_threshold?owner_id=ada",
  );
});

it("warns when several records together go over it, but not when they fit", async () => {
  permit(true, 2);
  const { unmount } = show(
    <OwnerThresholdNotice module="Leads" ownerId="ada" count={3} users={users} />,
  );
  expect((await screen.findByRole("status")).textContent).toContain("Ada can take 2 more records");
  unmount();
  show(<OwnerThresholdNotice module="Leads" ownerId="ada" count={2} users={users} />);
  await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("status")).toBeNull();
});

it("asks nothing for the present owner or a module without thresholds", () => {
  show(
    <>
      <OwnerThresholdNotice module="Leads" ownerId="ada" currentOwnerId="ada" />
      <OwnerThresholdNotice module="Vendors" ownerId="ada" />
      <OwnerThresholdNotice module="Leads" ownerId={null} />
    </>,
  );
  expect(apiFetch).not.toHaveBeenCalled();
});

it("shows what each scoring rule gave a scored record", async () => {
  apiFetch.mockResolvedValue({
    Entity_Scores__s: [
      { Scoring_Rule: { id: "a", name: "Steel", active: true }, Score: 20 },
      { Scoring_Rule: { id: "b", name: "Old", active: false }, Score: -5 },
    ],
  });
  const record = { id: "7", fields: { Score: 15 } } as never;
  const { unmount } = show(<RuleScores module="Leads" record={record} />);
  expect(await screen.findByText("Old (switched off)")).toBeTruthy();
  expect(screen.getByRole("region", { name: "Points by rule" }).textContent).toContain(
    "20Steel-5Old",
  );
  unmount();
  apiFetch.mockClear();
  show(<RuleScores module="Leads" record={{ id: "8", fields: { Score: null } } as never} />);
  expect(apiFetch).not.toHaveBeenCalled();
});
