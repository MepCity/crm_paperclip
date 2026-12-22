import { randomUUID } from "node:crypto";
import type { ConvertLeadInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import type { ClientRecordService } from "@/lib/api/client/http-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { ConvertedLeadGate } from "./converted-lead-gate";
import { LeadConvertScreen } from "./lead-convert-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));

let service: ClientRecordService;
let inputs: ConvertLeadInput[];

beforeEach(() => {
  navigation.push.mockClear();
  navigation.replace.mockClear();
  service = createClientRecordService(
    createFixtureRecordService(
      {
        orgId: randomUUID(),
        orgSlug: "org",
        orgName: "Org",
        userId: "u1",
        role: "admin",
      },
      { listMemberIds: async () => ["u1", "u2"] },
    ),
    {
      listUsers: async () => [
        { userId: "u1", name: "First User", email: "one@example.test" },
        { userId: "u2", name: "Second User", email: "two@example.test" },
      ],
    },
  );
  inputs = [];
  const convert = service.convertLead.bind(service);
  vi.spyOn(service, "convertLead").mockImplementation((id, input) => {
    inputs.push(input);
    return convert(id, input);
  });
});
afterEach(cleanup);

async function open(fields: Record<string, string>) {
  const lead = await service.create("Leads", { Last_Name: "Person", ...fields });
  render(
    <ApiProvider orgSlug="org" service={service}>
      <LeadConvertScreen orgSlug="org" recordId={lead.id} />
    </ApiProvider>,
  );
  await screen.findByRole("heading", { name: "Convert Lead" });
  return lead.id;
}
const convert = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: "Convert" }));
  await waitFor(() => expect(navigation.push).toHaveBeenCalled());
};

it("offers the account with the lead's company and reuses it in one click", async () => {
  const account = await service.create("Accounts", { Account_Name: "Known Works" });
  const user = userEvent.setup();
  await open({ Company: "known works" });
  await user.click(await screen.findByRole("button", { name: "Use existing: Known Works" }));
  await convert(user);
  expect(inputs[0]?.account).toEqual({ reuseId: account.id });
  expect((await service.get("Contacts", navigationTarget())).fields.Account_Name).toMatchObject({
    id: account.id,
  });
});

const navigationTarget = () => String(navigation.push.mock.calls[0]?.[0]).split("/").pop() ?? "";

it("chooses the contact that already has the lead's email, with its account", async () => {
  const account = await service.create("Accounts", { Account_Name: "Home Ltd" });
  const contact = await service.create("Contacts", {
    Last_Name: "Known",
    Email: "known@example.test",
    Account_Name: { module: "Accounts", id: account.id },
  });
  const user = userEvent.setup();
  await open({ Company: "Other Ltd", Email: "known@example.test" });
  await screen.findByText(/A contact with the email known@example.test already exists/);
  await waitFor(() =>
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: /Existing Contact/ }).value).toBe(
      "Known",
    ),
  );
  await convert(user);
  expect(inputs[0]).toMatchObject({
    account: { reuseId: account.id },
    contact: { reuseId: contact.id },
  });
});

it("finds an existing account beyond the first page by its name", async () => {
  for (let index = 0; index < 55; index += 1)
    await service.create("Accounts", { Account_Name: `Filler ${index}` });
  const wanted = await service.create("Accounts", { Account_Name: "Needle Works" });
  for (let index = 55; index < 110; index += 1)
    await service.create("Accounts", { Account_Name: `Filler ${index}` });
  const user = userEvent.setup();
  await open({ Company: "Haystack" });
  await user.click(screen.getByRole("button", { name: "Create New Account: Haystack" }));
  await user.click(screen.getAllByRole("radio", { name: "Choose existing" })[0] as HTMLElement);
  await user.type(screen.getByRole("textbox", { name: /Existing Account/ }), "needle");
  await screen.findByRole("option", { name: "Needle Works" });
  await user.keyboard("{Enter}");
  await convert(user);
  expect(inputs[0]?.account).toEqual({ reuseId: wanted.id });
});

it("passes the picked owner on to the new records", async () => {
  const user = userEvent.setup();
  await open({ Company: "Owner Co" });
  const button = screen.getByRole("button", { name: "Open owner picker" });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  await user.click(button);
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("radio", { name: /Second User/ }));
  await user.click(within(dialog).getByRole("button", { name: "Done" }));
  await convert(user);
  expect((await service.get("Contacts", navigationTarget())).fields.Owner).toBe("u2");
});

it("sends an opened converted lead to its contact and names its records on the convert page", async () => {
  const lead = await service.create("Leads", { Last_Name: "Gone", Company: "Gone Co" });
  const result = await service.convertLead(lead.id, {
    account: { create: {} },
    contact: { create: {} },
  });
  const view = render(
    <ApiProvider orgSlug="org" service={service}>
      <ConvertedLeadGate orgSlug="org" leadId={lead.id}>
        <span>Lead page</span>
      </ConvertedLeadGate>
    </ApiProvider>,
  );
  await waitFor(() =>
    expect(navigation.replace).toHaveBeenCalledWith(`/crm/org/tab/Contacts/${result.contactId}`),
  );
  expect(screen.queryByText("Lead page")).toBeNull();
  view.unmount();
  render(
    <ApiProvider orgSlug="org" service={service}>
      <LeadConvertScreen orgSlug="org" recordId={lead.id} />
    </ApiProvider>,
  );
  expect(await screen.findByText(/This lead is already converted/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Convert" })).toBeNull();
  expect(screen.getByRole("link", { name: "Gone Co" }).getAttribute("href")).toContain(
    `/tab/Accounts/${result.accountId}`,
  );
});
