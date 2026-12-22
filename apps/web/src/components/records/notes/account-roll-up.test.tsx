import { randomUUID } from "node:crypto";
import { createFixtureRecordService } from "@crm/core/records/fixture";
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
const wrapper = ({ children }: { children: ReactNode }) => (
  <ApiProvider orgSlug="org" service={service}>
    {children}
  </ApiProvider>
);

beforeEach(async () => {
  service = createClientRecordService(
    createFixtureRecordService({
      orgId: randomUUID(),
      orgSlug: "org",
      orgName: "Org",
      userId: "u1",
      role: "admin",
    }),
    { listUsers: async () => [{ userId: "u1", name: "User", email: "u@example.test" }] },
  );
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

it("shows the converted lead's note on the account once Show all Notes is ticked, and one edit or delete covers both pages", async () => {
  const user = userEvent.setup();
  const account = await service.get("Accounts", accountId);
  render(
    <NotesCardBody
      parentModule="Accounts"
      parentRecord={account}
      recordPath={(m, id) => `/${m}/${id}`}
    />,
    { wrapper },
  );
  const showAll = await screen.findByRole("checkbox", { name: "Show all Notes" });
  expect(showAll).toHaveProperty("checked", false);
  await user.click(showAll);
  expect(await screen.findAllByText("written on the lead")).toHaveLength(1);
  expect(screen.getByRole("link", { name: /Contacts: Roll/ })).toBeTruthy();
  await user.click(showAll);
  await waitFor(() => expect(screen.queryByText("written on the lead")).toBeNull());
  const stored = await service.list("Notes", { viewId: "all-notes", page: 1, perPage: 100 });
  expect(
    stored.records.filter((note) => note.fields.Note_Content === "written on the lead"),
  ).toHaveLength(1);
});

it("counts the activities of the account's deals", async () => {
  const badges = renderHook(() => useParentActivityBadges("Accounts", accountId), { wrapper });
  await waitFor(() => expect(badges.result.current.openActivities).toBe(1));
});
