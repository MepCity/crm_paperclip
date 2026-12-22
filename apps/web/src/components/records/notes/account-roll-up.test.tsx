import { randomUUID } from "node:crypto";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "@crm/core/access";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import type { OrgContext } from "@crm/core/tenancy/types";
import { cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import type { ClientRecordService } from "@/lib/api/client/http-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { useParentActivityBadges } from "@/lib/records/use-parent-activities";
import { NotesCardBody } from "./notes-card-body";

let service: ClientRecordService;
let accountId: string;
let org: OrgContext;
const wrapper = ({ children }: { children: ReactNode }) => (
  <ApiProvider orgSlug="org" service={service}>
    {children}
  </ApiProvider>
);

beforeEach(async () => {
  org = { orgId: randomUUID(), orgSlug: "org", orgName: "Org", userId: "u1", role: "admin" };
  service = createClientRecordService(createFixtureRecordService(org), {
    listUsers: async () => [{ userId: "u1", name: "User", email: "u@example.test" }],
  });
  const lead = await service.create("Leads", { Last_Name: "Roll", Company: "Roll Co" });
  await service.create("Notes", {
    Parent_Id: { module: "Leads", id: lead.id },
    Note_Content: "written on the lead",
  });
  await service.create("Tasks", {
    Subject: "Call back",
    Who_Id: { module: "Leads", id: lead.id },
  });
  const result = await service.convertLead(lead.id, {
    account: { create: {} },
    contact: { create: {} },
    deal: {
      create: { Deal_Name: "Roll deal", Stage: "Qualification", Closing_Date: "2027-01-01" },
    },
  });
  accountId = result.accountId as string;
});
afterEach(cleanup);

const card = async (as: ClientRecordService = service) => {
  const account = await as.get("Accounts", accountId);
  return render(
    <ApiProvider orgSlug="org" service={as}>
      <NotesCardBody
        parentModule="Accounts"
        parentRecord={account}
        recordPath={(m, id) => `/${m}/${id}`}
      />
    </ApiProvider>,
  );
};
const choose = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(screen.getByRole("button", { name: /Sort notes/ }));
  await user.click(await screen.findByRole("menuitemradio", { name }));
};

it("lists the notes of the account's contacts and deals until only the account is chosen", async () => {
  const user = userEvent.setup();
  await service.create("Notes", {
    Parent_Id: { module: "Accounts", id: accountId },
    Note_Content: "written on the account",
  });
  await card();
  expect(await screen.findAllByText("written on the lead")).toHaveLength(1);
  expect(screen.getByText("written on the account")).toBeTruthy();
  expect(screen.getByRole("link", { name: /Contacts: Roll/ })).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();

  await user.click(screen.getByRole("button", { name: /Sort notes/ }));
  const checked = (await screen.findAllByRole("menuitemradio"))
    .filter((item) => item.getAttribute("aria-checked") === "true")
    .map((item) => item.textContent);
  expect(checked).toEqual(["All Modules", "Recent Last"]);
  await user.click(screen.getByRole("menuitemradio", { name: "Only Accounts" }));
  await waitFor(() => expect(screen.queryByText("written on the lead")).toBeNull());
  expect(screen.getByText("written on the account")).toBeTruthy();

  await choose(user, "Recent First");
  expect(screen.getByRole("button", { name: /Recent First/ })).toBeTruthy();
  expect(screen.queryByText("written on the lead")).toBeNull();
  await choose(user, "All Modules");
  expect(await screen.findAllByText("written on the lead")).toHaveLength(1);
  const stored = await service.list("Notes", { viewId: "all-notes", page: 1, perPage: 100 });
  expect(
    stored.records.filter((note) => note.fields.Note_Content === "written on the lead"),
  ).toHaveLength(1);
});

it("shows a restricted reader no note of a contact they cannot read", async () => {
  const data: AccessData = {
    orgId: org.orgId,
    userId: "u2",
    version: 1,
    profile: { id: "p", kind: "standard", permissions: standardPermissions() },
    fieldRows: [],
    roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
    members: [
      { userId: "u1", roleId: "r", profileId: "p" },
      { userId: "u2", roleId: "r", profileId: "p" },
    ],
    groupMembers: [],
    // The account is shared; contacts and deals stay private to u1.
    defaults: [{ module: "Accounts", level: "public_read" }],
    rules: [],
  };
  const restricted = createClientRecordService(
    createFixtureRecordService(
      { ...org, userId: "u2", role: "member" },
      { access: async () => buildAccessSnapshot(data) },
    ),
    { listUsers: async () => [] },
  );
  await service.create("Notes", {
    Parent_Id: { module: "Accounts", id: accountId },
    Note_Content: "written on the account",
  });
  await card(restricted);
  expect(await screen.findByText("written on the account")).toBeTruthy();
  // The administrator's card shows both, so waiting for that proves the note would have arrived.
  cleanup();
  await card();
  expect(await screen.findByText("written on the lead")).toBeTruthy();
  cleanup();
  await card(restricted);
  expect(await screen.findByText("written on the account")).toBeTruthy();
  await new Promise((done) => setTimeout(done, 100));
  expect(screen.queryByText("written on the lead")).toBeNull();
  expect(screen.queryByText(/Roll deal|Contacts/)).toBeNull();
});

it("counts the activities of the account's deals", async () => {
  const badges = renderHook(() => useParentActivityBadges("Accounts", accountId), { wrapper });
  await waitFor(() => expect(badges.result.current.openActivities).toBe(1));
});
