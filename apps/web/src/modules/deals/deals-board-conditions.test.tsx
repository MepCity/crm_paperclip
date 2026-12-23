import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { DealsBoard } from "./deals-board";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
afterEach(cleanup);

test("related-module conditions reach the column counts and the cards", async () => {
  const ctx = {
    orgId: "board-conditions",
    orgSlug: "board",
    orgName: "Board",
    userId: "author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const service = createClientRecordService(fixture, { listUsers: async () => [] });
  const summarize = vi.spyOn(service, "summarize");
  const list = vi.spyOn(service, "list");
  const relatedModules = [{ module: "Tasks" as const, presence: "with" as const, criteria: [] }];
  const metadata = await fixture.getModule("Deals");
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <DealsBoard
        metadata={metadata}
        orgSlug={ctx.orgSlug}
        ownerNames={{}}
        viewId="all-deals"
        perPage={10}
        conditions={{ relatedModules }}
        linkField="Deal_Name"
        createLabel="Create Deal"
        createHref="/create"
        recordHref={(id) => `/record/${id}`}
        onExit={() => {}}
      />
    </ApiProvider>,
  );
  await waitFor(() => expect(list).toHaveBeenCalled());
  expect(summarize).toHaveBeenCalledWith("Deals", expect.objectContaining({ relatedModules }));
  for (const [, query] of list.mock.calls) expect(query).toMatchObject({ relatedModules });
});
