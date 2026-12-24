import type { ClientPermissions } from "@crm/core/access";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, configure, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PermissionsProvider } from "@/lib/access/permissions";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { type MassTool, massToolAllowed } from "../list/mass-tools";
import { MassToolsPage } from "./mass-tools-page";

configure({ asyncUtilTimeout: 5000 });
const navigation = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));

const ctx = {
  orgSlug: "org-1",
  orgName: "Org",
  userId: "user-1",
  role: "admin" as const,
};
let orgId = "";
beforeEach(() => {
  orgId = crypto.randomUUID();
  navigation.push.mockClear();
});
afterEach(cleanup);

async function show(type: MassTool, permissions: ClientPermissions | null = null) {
  const records = createFixtureRecordService(
    { ...ctx, orgId },
    { listMemberIds: async () => [ctx.userId, "rep"] },
  );
  const ids: string[] = [];
  for (let at = 1; at <= 12; at++) {
    const lead = await records.create("Leads", {
      Last_Name: `Mass ${String(at).padStart(2, "0")}`,
      Company: at === 12 ? "Odd one" : "Mass tools",
    });
    ids.push(lead.id);
  }
  const service = createClientRecordService(records, {
    listUsers: async () => [
      { userId: ctx.userId, name: "Ayşe", email: "a@example.test" },
      { userId: "rep", name: "Barış", email: "b@example.test" },
      { userId: "left", name: "Cem", email: "c@example.test", inactive: true },
    ],
  });
  const list = vi.spyOn(service, "list");
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <PermissionsProvider permissions={permissions}>
        <MassToolsPage
          type={type}
          orgSlug={ctx.orgSlug}
          module="Leads"
          singular="Lead"
          plural="Leads"
          allView="All Leads"
          linkField="Full_Name"
          linkFieldLabel="Lead Name"
        />
      </PermissionsProvider>
    </ApiProvider>,
  );
  return { records, list, ids, service };
}
const setup = () => userEvent.setup();
type User = ReturnType<typeof setup>;
const byCompany = async (user: User, value: string) => {
  await user.selectOptions(await screen.findByLabelText("Field 1"), "Company");
  await user.type(screen.getByLabelText("Value 1"), value);
};
const search = () => screen.getByRole("button", { name: "Search" });

it("reads nothing before the search, then shows ten records at a time", async () => {
  const user = setup();
  const { list } = await show("mass_delete");
  await screen.findByRole("region", { name: "Mass Delete" });
  await byCompany(user, "Mass tools");
  expect(list).not.toHaveBeenCalled();
  await user.click(search());
  const table = within(await screen.findByRole("table", { name: "Leads" }));
  await waitFor(() => expect(table.getAllByRole("row")).toHaveLength(11));
  expect(list).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Total Records").textContent).toBe("Total Records 11");
  // The same question is not asked twice.
  expect(search()).toHaveProperty("disabled", true);
  await user.click(table.getByRole("checkbox", { name: "Select all records on this page" }));
  expect(screen.getByText("10 Records Selected.")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Next" }));
  await waitFor(() => expect(table.getAllByRole("row")).toHaveLength(2));
  expect(screen.queryByText(/Selected\./)).toBeNull();
  await user.click(screen.getByRole("button", { name: "Hide" }));
  expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Show" }));
  await user.type(screen.getByLabelText("Value 1"), "x");
  expect(search()).toHaveProperty("disabled", false);
});

it("asks for a complete condition, and lists everything without one", async () => {
  const user = setup();
  const { list } = await show("mass_update");
  await user.selectOptions(await screen.findByLabelText("Field 1"), "Company");
  await user.click(search());
  expect(screen.getByRole("alert").textContent).toBe("Complete every condition, or remove it.");
  expect(list).not.toHaveBeenCalled();
  await user.selectOptions(screen.getByLabelText("Field 1"), "");
  await user.click(search());
  await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
  expect(list.mock.calls[0]?.[1]).not.toHaveProperty("filters");
});

it("deletes the ticked records only after the question of the list", async () => {
  const user = setup();
  const { records, ids } = await show("mass_delete");
  await byCompany(user, "Odd one");
  await screen.findByRole("region", { name: "Mass Delete" });
  await user.click(search());
  await user.click(await screen.findByRole("checkbox", { name: /Mass 12/ }));
  await user.click(screen.getByRole("button", { name: "Mass Delete" }));
  const question = within(await screen.findByRole("alertdialog"));
  expect(await records.get("Leads", ids[11] ?? "")).toBeTruthy();
  await user.click(question.getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await expect(records.get("Leads", ids[11] ?? "")).rejects.toThrow();
  expect(await records.get("Leads", ids[0] ?? "")).toBeTruthy();
});

it("deletes nothing when one of them is gone, and shows what is left", async () => {
  const user = setup();
  const { records, ids } = await show("mass_delete");
  await byCompany(user, "Mass tools");
  await user.click(search());
  await user.click(await screen.findByRole("checkbox", { name: /Mass 11/ }));
  await user.click(screen.getByRole("checkbox", { name: /Mass 10/ }));
  await user.click(screen.getByRole("button", { name: "Mass Delete" }));
  const question = within(await screen.findByRole("alertdialog"));
  await records.delete("Leads", [ids[10] ?? ""]);
  await user.click(question.getByRole("button", { name: "Delete" }));
  expect(await question.findByText("Record not found.")).toBeTruthy();
  expect(await records.get("Leads", ids[9] ?? "")).toBeTruthy();
  await user.click(question.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("checkbox", { name: /Mass 11/ })).toBeNull());
  expect(screen.getByText("1 Record Selected.")).toBeTruthy();
});

it("moves records from one person to another", async () => {
  const user = setup();
  const { records, ids, list } = await show("mass_transfer");
  await byCompany(user, "Mass tools");
  expect(search()).toHaveProperty("disabled", true);
  await user.selectOptions(screen.getByLabelText("Transfer From"), "Ayşe");
  await user.selectOptions(screen.getByLabelText("Transfer To"), "Barış");
  await user.click(search());
  await user.click(await screen.findByRole("checkbox", { name: /Mass 11/ }));
  expect(JSON.stringify(list.mock.calls[0]?.[1].filters)).toContain('"value":"user-1"');
  await user.click(screen.getByRole("button", { name: "Mass Transfer" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Change Owner" }));
  await user.click(dialog.getByRole("button", { name: "Change Owner" }));
  await waitFor(async () =>
    expect((await records.get("Leads", ids[10] ?? "")).fields.Owner).toBe("rep"),
  );
  expect((await records.get("Leads", ids[1] ?? "")).fields.Owner).toBe("user-1");
});

it("takes records from somebody who has left, but gives them none", async () => {
  const user = setup();
  await show("mass_transfer");
  await screen.findByRole("region", { name: "Mass Transfer" });
  const names = (label: string) =>
    within(screen.getByLabelText(label))
      .getAllByRole("option")
      .slice(1)
      .map(({ textContent }) => textContent);
  await waitFor(() => expect(names("Transfer From")).toEqual(["Ayşe", "Barış", "Cem"]));
  expect(names("Transfer To")).toEqual(["Ayşe", "Barış"]);
  await user.selectOptions(screen.getByLabelText("Transfer From"), "Ayşe");
  await user.selectOptions(screen.getByLabelText("Transfer To"), "Ayşe");
  expect(search()).toHaveProperty("disabled", true);
});

it("keeps counting the chosen leads while the converted ones leave the list", async () => {
  const user = setup();
  const { service, ids } = await show("mass_convert");
  const convert = service.convertLead.bind(service);
  let refuse = true;
  service.convertLead = async (id, input) => {
    if (id === ids[9] && refuse) throw new Error("Not this one");
    return convert(id, input);
  };
  await byCompany(user, "Mass tools");
  await user.click(search());
  await user.click(await screen.findByRole("checkbox", { name: /Mass 11/ }));
  await user.click(screen.getByRole("checkbox", { name: /Mass 10/ }));
  await user.click(screen.getByRole("button", { name: "Mass Convert" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Mass Convert" }));
  await user.click(dialog.getByRole("button", { name: "Convert" }));
  await dialog.findByText("Not this one");
  await waitFor(() => expect(screen.queryByRole("checkbox", { name: /Mass 11/ })).toBeNull());
  expect(dialog.getByRole("alert").textContent).toContain("1 of 2");
  // The second run still knows whom to repeat.
  refuse = false;
  await user.click(dialog.getByRole("button", { name: "Convert" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Mass Convert" })).toBeNull());
  await waitFor(() => expect(screen.queryByRole("checkbox", { name: /Mass 10/ })).toBeNull());
});

it.each([
  ["mass_update", "Mass Update"],
  ["mass_convert", "Mass Convert"],
] as const)("opens the window of the list for %s", async (type, name) => {
  const user = setup();
  await show(type);
  await byCompany(user, "Odd one");
  await user.click(search());
  await user.click(await screen.findByRole("checkbox", { name: /Mass 12/ }));
  await user.click(screen.getByRole("button", { name }));
  expect(await screen.findByRole("dialog", { name })).toBeTruthy();
});

it("is closed to a profile without the action and to a module without it", async () => {
  const none = {
    massUpdate: false,
    massDelete: true,
    delete: false,
    changeOwner: false,
    convert: false,
  };
  const flags = none as unknown as ClientPermissions["modules"][string];
  for (const type of ["mass_update", "mass_delete", "mass_transfer", "mass_convert"] as const) {
    expect(massToolAllowed(type, "Leads", flags)).toBe(false);
    expect(massToolAllowed(type, "Leads", undefined)).toBe(true);
  }
  expect(massToolAllowed("mass_convert", "Contacts", undefined)).toBe(false);
  expect(massToolAllowed("mass_delete", "Quotes", undefined)).toBe(false);
  const { list } = await show("mass_update", {
    modules: { Leads: none },
    tools: {},
    admin: {},
  } as unknown as ClientPermissions);
  expect(await screen.findByTestId("access-denied")).toBeTruthy();
  expect(list).not.toHaveBeenCalled();
});
