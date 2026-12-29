import { randomUUID } from "node:crypto";
import type { ListQuery, ModuleApiName } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { CampaignMembersCardBody } from "@/components/records/detail/campaign-members-card-body";
import { ContactRolesCardBody } from "@/components/records/detail/contact-roles-card-body";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { decodeCriteria, encodeCriteria } from "@/lib/api/wire/codec";
import { PrintContent } from "@/lib/records/print-content";
import { render } from "@/test/render";
import { CampaignMembershipsCardBody } from "./campaign-memberships-card-body";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(cleanup);

function setup() {
  const ctx = {
    ...{ orgId: randomUUID(), orgSlug: "campaigns", orgName: "Campaigns" },
    ...{ userId: "user", role: "admin" as const },
  };
  const records = createFixtureRecordService(ctx);
  const service = createClientRecordService(records, { listUsers: async () => [] });
  // With the limits that the server puts on a filter.
  const list = (module: ModuleApiName, { filters, ...query }: ListQuery) =>
    service.list(module, {
      ...query,
      ...(filters ? { filters: decodeCriteria(encodeCriteria(filters)) } : {}),
    });
  const show = (card: ReactNode, printing = false) =>
    render(
      <ApiProvider orgSlug={ctx.orgSlug} service={{ ...service, list }}>
        <PrintContent.Provider value={printing}>{card}</PrintContent.Provider>
      </ApiProvider>,
    );
  return { records, show };
}
const path = (id: string) => `/records/${id}`;
const names = () =>
  screen
    .getAllByRole("link")
    .filter((link) => link.getAttribute("href")?.startsWith("/records/"))
    .map((link) => link.textContent);
async function choose(column: string, item: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: `${column} column options` }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

test("sorts the campaigns of a record by every column", async () => {
  const { records, show } = setup();
  const lead = await records.create("Leads", { Last_Name: "Sample", Company: "Example" });
  const values = [
    ["B", "Active", "Webinar", "2026-01-03", "2026-02-01", "Invited"],
    ["C", "Planning", "Conference", "2026-01-01", "2026-02-03", "Sent"],
    ["A", "Complete", "Trade Show", "2026-01-02", "2026-02-02", "Opened"],
  ] as const;
  for (const [Campaign_Name, Status, Type, Start_Date, End_Date, Member_Status] of values) {
    const campaign = await records.create("Campaigns", {
      ...{ Campaign_Name, Status, Type, Start_Date, End_Date },
    });
    await records.create("Campaign_Members", {
      ...{ Campaign: { module: "Campaigns", id: campaign.id }, Member_Status },
      Lead: { module: "Leads", id: lead.id },
    });
  }
  show(<CampaignMembershipsCardBody module="Leads" recordId={lead.id} campaignPath={path} />);
  await screen.findByRole("link", { name: "A" });
  await choose("Campaign Name", "Asc");
  await waitFor(() => expect(names()).toEqual(["A", "B", "C"]));
  await choose("Start Date", "Asc");
  await waitFor(() => expect(names()).toEqual(["C", "A", "B"]));
  await choose("End Date", "Desc");
  await waitFor(() => expect(names()).toEqual(["C", "A", "B"]));
  for (const column of ["Status", "Type", "Member Status"]) {
    await choose(column, "Asc");
    await waitFor(() =>
      expect(screen.getByRole("columnheader", { name: column }).getAttribute("aria-sort")).toBe(
        "ascending",
      ),
    );
    expect(names()).toHaveLength(3);
  }
});

test("sorts the members of a campaign by a field of the lead", async () => {
  const { records, show } = setup();
  const campaignRecord = await records.create("Campaigns", {
    Campaign_Name: "Spring",
    Type: "Webinar",
  });
  for (const [Last_Name, Phone] of [
    ["A", "5550102"],
    ["B", "5550103"],
    ["C", "5550101"],
  ] as const) {
    const lead = await records.create("Leads", { Last_Name, Phone, Company: "Example" });
    await records.create("Campaign_Members", {
      Campaign: { module: "Campaigns", id: campaignRecord.id },
      Lead: { module: "Leads", id: lead.id },
    });
  }
  show(
    <CampaignMembersCardBody
      campaignRecord={campaignRecord}
      memberKind="Lead"
      recordPath={(_, id) => path(id)}
    />,
  );
  await choose("Phone", "Asc");
  await waitFor(() => expect(names()).toEqual(["C", "A", "B"]));
  await choose("Lead Name", "Desc");
  await waitFor(() => expect(names()).toEqual(["C", "B", "A"]));
});

test("prints more rows than one filter can name", { timeout: 60_000 }, async () => {
  const { records, show } = setup();
  const lead = await records.create("Leads", { Last_Name: "Sample", Company: "Example" });
  const campaignRecord = await records.create("Campaigns", {
    Campaign_Name: "Spring",
    Type: "Webinar",
  });
  const account = await records.create("Accounts", { Account_Name: "Example" });
  const deal = await records.create("Deals", {
    ...{ Deal_Name: "Deal", Stage: "Qualification", Closing_Date: "2026-12-31" },
    Account_Name: { module: "Accounts", id: account.id },
  });
  for (let index = 0; index < 501; index += 1) {
    const campaign = await records.create("Campaigns", {
      Campaign_Name: `Campaign ${index}`,
      Type: "Webinar",
    });
    const contact = await records.create("Contacts", { Last_Name: `Contact ${index}` });
    const Contact = { module: "Contacts", id: contact.id };
    await records.create("Campaign_Members", {
      Campaign: { module: "Campaigns", id: campaign.id },
      Lead: { module: "Leads", id: lead.id },
    });
    await records.create("Campaign_Members", {
      ...{ Campaign: { module: "Campaigns", id: campaignRecord.id }, Contact },
    });
    await records.create("Contact_Roles", { Deal: { module: "Deals", id: deal.id }, Contact });
  }
  for (const [card, name] of [
    [
      <CampaignMembershipsCardBody key="1" module="Leads" recordId={lead.id} campaignPath={path} />,
      "Campaign",
    ],
    [
      <CampaignMembersCardBody
        key="2"
        campaignRecord={campaignRecord}
        memberKind="Contact"
        recordPath={(_, id) => path(id)}
      />,
      "Contact",
    ],
    [
      <ContactRolesCardBody key="3" dealId={deal.id} contactPath={path} accountPath={path} />,
      "Contact",
    ],
  ] as const) {
    show(card, true);
    await waitFor(() => expect(names().filter((one) => one?.startsWith(name))).toHaveLength(501), {
      timeout: 20_000,
    });
    cleanup();
  }
});
