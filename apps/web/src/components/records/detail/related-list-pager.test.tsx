import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { CampaignMembersCardBody } from "./campaign-members-card-body";
import { RelatedDealsCardBody } from "./related-deals-card-body";
import { RelatedListPager } from "./related-list-pager";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const ctx = {
  orgId: "related-pager-org",
  orgSlug: "related-pager-org",
  orgName: "Test Org",
  userId: "user-1",
  role: "admin" as const,
};
let run = 0;

/** The real picker, hooks and queries over a store of its own. */
function createStore() {
  run += 1;
  const records = createFixtureRecordService({ ...ctx, orgId: `${ctx.orgId}-${run}` });
  const service = createClientRecordService(records, {
    listUsers: async () => [{ userId: ctx.userId, name: "User", email: "user@example.test" }],
  });
  return { records, service };
}

afterEach(() => {
  cleanup();
});

it("shows ten deals on a page and the others on the next", async () => {
  const user = userEvent.setup();
  const store = createStore();
  const account = await store.records.create("Accounts", { Account_Name: "Acme" });
  for (let index = 1; index <= 11; index += 1)
    await store.records.create("Deals", {
      Deal_Name: `Deal ${index}`,
      Stage: "Qualification",
      Closing_Date: "2026-12-31",
      Account_Name: { module: "Accounts", id: account.id },
    });
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={store.service}>
      <RelatedDealsCardBody
        managerRecord={account}
        filterField="Account_Name"
        dealRecordPath={(id) => `/Deals/${id}`}
      />
    </ApiProvider>,
  );
  await waitFor(() => expect(screen.getAllByRole("link", { name: /^Deal / })).toHaveLength(10), {
    timeout: 5000,
  });
  await user.click(screen.getByRole("button", { name: "Next" }));
  await waitFor(() => expect(screen.getAllByRole("link", { name: /^Deal / })).toHaveLength(1), {
    timeout: 5000,
  });
  expect(screen.getByRole("button", { name: "Next" })).toHaveProperty("disabled", true);
});

it("shows a campaign's contacts even when a hundred leads were added later", async () => {
  const store = createStore();
  const campaign = await store.records.create("Campaigns", {
    Campaign_Name: "Spring",
    Type: "Email",
  });
  const link = { module: "Campaigns" as const, id: campaign.id };
  const contact = await store.records.create("Contacts", { Last_Name: "Early" });
  await store.records.create("Campaign_Members", {
    Campaign: link,
    Contact: { module: "Contacts", id: contact.id },
  });
  for (let index = 1; index <= 101; index += 1) {
    const lead = await store.records.create("Leads", { Last_Name: `Lead ${index}`, Company: "X" });
    await store.records.create("Campaign_Members", {
      Campaign: link,
      Lead: { module: "Leads", id: lead.id },
    });
  }
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={store.service}>
      <CampaignMembersCardBody
        campaignRecord={campaign}
        memberKind="Contact"
        recordPath={(module, id) => `/${module}/${id}`}
      />
    </ApiProvider>,
  );
  expect(await screen.findByRole("link", { name: "Early" }, { timeout: 5000 })).toBeTruthy();
});

it("goes a page back when the last row of a page is gone", async () => {
  const onPageChange = vi.fn();
  const pager = (page: number, count: number, loading = false) => (
    <RelatedListPager
      page={page}
      loading={loading}
      count={count}
      moreRecords={false}
      onPageChange={onPageChange}
    />
  );
  const { rerender } = render(pager(2, 1));
  expect(screen.getByText("11 - 11")).toBeTruthy();
  expect(onPageChange).not.toHaveBeenCalled();
  rerender(pager(2, 0));
  expect(onPageChange).toHaveBeenCalledWith(1);
  rerender(pager(1, 0));
  expect(onPageChange).toHaveBeenCalledOnce();
});

it("tells the rows that are there while the next page loads, and waits for them", () => {
  const onPageChange = vi.fn();
  const pager = (page: number, count: number, loading: boolean) => (
    <RelatedListPager
      page={page}
      loading={loading}
      count={count}
      moreRecords
      onPageChange={onPageChange}
    />
  );
  const disabled = () =>
    ["Previous", "Next"].map((name) =>
      screen.getByRole("button", { name }).hasAttribute("disabled"),
    );
  const { rerender } = render(pager(1, 10, false));
  expect(disabled()).toEqual([true, false]);
  rerender(pager(2, 10, true));
  expect(screen.getByText("1 - 10")).toBeTruthy();
  expect(disabled()).toEqual([true, true]);
  rerender(pager(2, 4, false));
  expect(screen.getByText("11 - 14")).toBeTruthy();
  expect(disabled()).toEqual([false, false]);
  // An empty answer that belongs to another page takes nobody back.
  rerender(pager(3, 0, true));
  expect(onPageChange).not.toHaveBeenCalled();
});
