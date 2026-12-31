import { randomUUID } from "node:crypto";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "@crm/core/access";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { CampaignMembersCardBody } from "./campaign-members-card-body";
import {
  RelatedCountsProvider,
  RelatedListIdProvider,
  useRelatedCountText,
} from "./related-counts";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(cleanup);

const Rail = () => <output>{useRelatedCountText("members") ?? "none"}</output>;

async function open(contacts: boolean) {
  const org = {
    ...{ orgId: randomUUID(), orgSlug: "org", orgName: "Org" },
    ...{ userId: "u1", role: "admin" as const },
  };
  const owner = createFixtureRecordService(org);
  const contact = await owner.create("Contacts", { Last_Name: "Member" });
  const campaign = await owner.create("Campaigns", {
    Campaign_Name: "Fair",
    Type: "Conference",
  });
  await owner.create("Campaign_Members", {
    Campaign: { module: "Campaigns", id: campaign.id },
    Contact: { module: "Contacts", id: contact.id },
  });
  const permissions = standardPermissions();
  const data: AccessData = {
    ...{ orgId: org.orgId, userId: "u2", version: 1 },
    profile: {
      id: "p",
      kind: "standard",
      permissions: {
        ...permissions,
        modules: {
          ...permissions.modules,
          Contacts: { ...permissions.modules.Contacts, view: contacts },
        } as typeof permissions.modules,
      },
    },
    fieldRows: [],
    roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
    members: [
      { userId: "u1", roleId: "r", profileId: "p" },
      { userId: "u2", roleId: "r", profileId: "p" },
    ],
    groupMembers: [],
    defaults: [
      { module: "Campaigns", level: "public_read" },
      { module: "Contacts", level: "public_read" },
    ],
    rules: [],
  };
  const reader = createClientRecordService(
    createFixtureRecordService(
      { ...org, userId: "u2", role: "member" },
      { access: async () => buildAccessSnapshot(data) },
    ),
    { listUsers: async () => [] },
  );
  render(
    <ApiProvider orgSlug="org" service={reader}>
      <RelatedCountsProvider>
        <Rail />
        <RelatedListIdProvider value="members">
          <CampaignMembersCardBody
            campaignRecord={campaign}
            memberKind="Contact"
            recordPath={(module, id) => `/${module}/${id}`}
          />
        </RelatedListIdProvider>
      </RelatedCountsProvider>
    </ApiProvider>,
  );
}

it("counts the members that the card lists", async () => {
  await open(true);
  await screen.findByRole("link", { name: "Member" });
  expect(screen.getByRole("status").textContent).toBe("1");
});

it("counts nobody for a reader who gets no list of contacts", async () => {
  await open(false);
  await screen.findByText("Unable to load records.");
  expect(screen.getByRole("status").textContent).toBe("none");
});
