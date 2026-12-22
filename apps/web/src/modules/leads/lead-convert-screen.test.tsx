import { RecordLockedForApprovalError } from "@crm/core/errors";
import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PermissionsProvider } from "@/lib/access";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import type { ClientRecordService } from "@/lib/api/client/http-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { FormatProvider } from "@/lib/format-context";
import { LeadConvertScreen } from "./lead-convert-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => navigation }));

const ctx = {
  orgId: "lead-convert-org",
  orgSlug: "lead-convert-org",
  orgName: "Lead Convert Org",
  userId: "lead-convert-user",
  role: "admin" as const,
};

let service: ClientRecordService;
let leadId: string;

async function renderScreen() {
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <LeadConvertScreen orgSlug={ctx.orgSlug} recordId={leadId} />
    </ApiProvider>,
  );
  await screen.findByRole("heading", { name: "Convert Lead" });
}

beforeEach(async () => {
  navigation.push.mockClear();
  service = createClientRecordService(createFixtureRecordService(ctx), {
    listUsers: async () => [{ userId: ctx.userId, name: "Convert User", email: "c@example.test" }],
  });
  leadId = (await service.create("Leads", { Last_Name: "Dialog", Company: "Dialog Co" })).id;
});
afterEach(cleanup);

describe("LeadConvertScreen", () => {
  it("shows the lead identity, hides the deal fields and prefills the owner", async () => {
    await renderScreen();
    expect(
      screen.getByRole("heading", { name: "Convert Lead" }).parentElement?.textContent,
    ).toContain("Dialog Co");
    expect(screen.queryByLabelText(/Closing Date/)).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    await waitFor(() =>
      expect((screen.getByLabelText("Owner of the New Records") as HTMLInputElement).value).toBe(
        "Convert User",
      ),
    );
  });

  it("links the conversion mapping to its settings page", async () => {
    await renderScreen();
    expect(
      screen.getByRole("link", { name: "Lead Conversion Mapping" }).getAttribute("href"),
    ).toBe(`/crm/${ctx.orgSlug}/settings/modules/Leads/conversion-mapping`);
  });

  it("offers no mapping link to a member who may not customise modules", async () => {
    render(
      <PermissionsProvider
        permissions={{ admin: { moduleCustomization: false }, modules: {} } as never}
      >
        <ApiProvider orgSlug={ctx.orgSlug} service={service}>
          <LeadConvertScreen orgSlug={ctx.orgSlug} recordId={leadId} />
        </ApiProvider>
      </PermissionsProvider>,
    );
    await screen.findByRole("heading", { name: "Convert Lead" });
    expect(screen.queryByRole("link", { name: "Lead Conversion Mapping" })).toBeNull();
  });

  it("expands the deal fields with the company as deal name and validates required ones", async () => {
    const user = userEvent.setup();
    await renderScreen();
    await user.click(screen.getByRole("checkbox", { name: /Create a new Deal/ }));
    expect((screen.getByLabelText(/Deal Name/) as HTMLInputElement).value).toBe("Dialog Co");
    await user.click(screen.getByRole("button", { name: "Convert" }));
    expect(await screen.findByText("Closing Date is required.")).toBeTruthy();
    expect(navigation.push).not.toHaveBeenCalled();
    expect((await service.get("Leads", leadId)).fields.Converted__s).not.toBe(true);
  });

  it("reads the deal amount and closing date in the organization format", async () => {
    const user = userEvent.setup();
    render(
      <FormatProvider format={formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT)}>
        <ApiProvider orgSlug={ctx.orgSlug} service={service}>
          <LeadConvertScreen orgSlug={ctx.orgSlug} recordId={leadId} />
        </ApiProvider>
      </FormatProvider>,
    );
    await screen.findByRole("heading", { name: "Convert Lead" });
    await user.click(screen.getByRole("checkbox", { name: /Create a new Deal/ }));
    const amount = screen.getByRole("textbox", { name: /Amount/ });
    const closing = screen.getByRole("textbox", { name: /Closing Date/ });
    await user.type(amount, "1.23.4");
    await user.type(closing, "31.12.0006");
    await user.click(screen.getByRole("button", { name: "Convert" }));
    expect(await screen.findByText("Please enter a valid Amount.")).toBeTruthy();
    expect(screen.getByText("Please enter a valid Closing Date.")).toBeTruthy();
    expect(navigation.push).not.toHaveBeenCalled();
    await user.clear(amount);
    await user.type(amount, "25000,50");
    await user.clear(closing);
    await user.type(closing, "31.12.2026");
    await user.click(screen.getByRole("button", { name: "Convert" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalled());
    const [view] = await service.listViews("Deals");
    const deals = await service.list("Deals", {
      viewId: view?.id ?? "",
      page: 1,
      perPage: 100,
      filters: { field: "Deal_Name", comparator: "equal", value: "Dialog Co" },
    });
    expect(deals.records.map((deal) => [deal.fields.Amount, deal.fields.Closing_Date])).toEqual([
      [25000.5, "2026-12-31"],
    ]);
  });

  it("refuses a lead that waits for approval and says why", async () => {
    const user = userEvent.setup();
    service = createClientRecordService(
      createFixtureRecordService(ctx, {
        writeObserver: {
          assertEditable: async ({ ids }) => {
            if (ids.includes(leadId)) throw new RecordLockedForApprovalError();
          },
          afterWrite: async () => undefined,
        },
      }),
      { listUsers: async () => [] },
    );
    await renderScreen();
    await user.click(screen.getByRole("button", { name: "Convert" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This record is locked while an approval is pending.",
    );
    expect(navigation.push).not.toHaveBeenCalled();
    expect((await service.get("Leads", leadId)).fields.Converted__s).not.toBe(true);
  });

  it("requires a chosen record in existing mode", async () => {
    const user = userEvent.setup();
    await renderScreen();
    await user.click(screen.getByRole("button", { name: "Create New Account: Dialog Co" }));
    await user.click(screen.getAllByRole("radio", { name: "Choose existing" })[0] as HTMLElement);
    await user.click(screen.getByRole("button", { name: "Convert" }));
    expect(await screen.findByText("Choose an account to convert into.")).toBeTruthy();
  });

  it("converts and opens the new contact", async () => {
    const user = userEvent.setup();
    await renderScreen();
    await user.click(screen.getByRole("button", { name: "Convert" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalled());
    expect(navigation.push.mock.calls[0]?.[0]).toMatch(/\/tab\/Contacts\/\w+$/);
    expect((await service.get("Leads", leadId)).fields.Converted__s).toBe(true);
  });

  it("cancels back to the lead", async () => {
    const user = userEvent.setup();
    await renderScreen();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(navigation.push).toHaveBeenCalledWith(`/crm/${ctx.orgSlug}/tab/Leads/${leadId}`);
  });

  it("shows the server error and stays put when conversion fails", async () => {
    const user = userEvent.setup();
    vi.spyOn(service, "convertLead").mockRejectedValueOnce(new Error("Boom"));
    await renderScreen();
    await user.click(screen.getByRole("button", { name: "Convert" }));
    expect((await screen.findAllByText("Boom")).length).toBeGreaterThan(0);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("names the owner, not the user id, in the existing account picker", async () => {
    const user = userEvent.setup();
    await service.create("Accounts", { Account_Name: "Picker Owned Co", Owner: ctx.userId });
    await renderScreen();
    await user.click(screen.getByRole("button", { name: /Create New Account:/ }));
    await user.click(screen.getAllByRole("radio", { name: /Choose existing/ })[0] as HTMLElement);
    await user.click(await screen.findByRole("button", { name: /Open .* lookup/ }));
    const row = await screen.findByRole("row", { name: /Picker Owned Co/ });
    expect(row.textContent).toContain("Convert User");
    expect(row.textContent).not.toContain(ctx.userId);
  });
});
