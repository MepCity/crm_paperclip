import { createFixtureRecordService } from "@crm/core/records/fixture";
import { PipelineService } from "@crm/core/records/pipeline-service";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

test("shows the stages and the deals of one pipeline at a time", async () => {
  const ctx = {
    orgId: "board-pipelines",
    orgSlug: "board",
    orgName: "Board",
    userId: "author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const account = await fixture.create("Accounts", { Account_Name: "Synthetic" });
  const pipelines = new PipelineService(ctx);
  await pipelines.savePipeline((await pipelines.read()).revision, {
    name: "Renewals",
    isDefault: false,
    stages: ["Needs Analysis", "Closed Won"],
  });
  for (const [name, Pipeline] of [
    ["New business", "Standard"],
    ["Renewal", "Renewals"],
  ] as const)
    await fixture.create("Deals", {
      Deal_Name: name,
      Account_Name: { module: "Accounts", id: account.id },
      Closing_Date: "2027-01-01",
      Stage: "Needs Analysis",
      Pipeline,
    });
  render(
    <ApiProvider
      orgSlug={ctx.orgSlug}
      service={createClientRecordService(fixture, { listUsers: async () => [] })}
    >
      <DealsBoard
        metadata={await fixture.getModule("Deals")}
        orgSlug={ctx.orgSlug}
        ownerNames={{}}
        viewId="all-deals"
        perPage={10}
        linkField="Deal_Name"
        createLabel="Create Deal"
        createHref="/create"
        recordHref={(id) => `/record/${id}`}
        onExit={() => {}}
      />
    </ApiProvider>,
  );
  expect(await screen.findByText("New business")).toBeTruthy();
  expect(screen.queryByText("Renewal")).toBeNull();
  expect(screen.getAllByText("Qualification").length).toBeGreaterThan(0);
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Pipeline" }), "Renewals");
  expect(await screen.findByText("Renewal")).toBeTruthy();
  expect(screen.queryByText("New business")).toBeNull();
  expect(screen.queryByText("Qualification")).toBeNull();
});
