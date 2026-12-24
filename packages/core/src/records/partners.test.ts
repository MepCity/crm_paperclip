import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { OrgContext } from "../tenancy/types";
import { createFixtureRecordService } from "./fixture";
import { PARTNER_COMPANIES, PARTNER_CONTACTS } from "./partners";

const make = () => {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "test",
    orgName: "Test",
    userId: "admin",
    role: "admin",
  };
  return createFixtureRecordService(ctx);
};
type Service = ReturnType<typeof make>;
const company = async (service: Service, name: string) => {
  const { id } = await service.create(PARTNER_COMPANIES, {
    Partner_Company_Name: name,
    Partner_Status: "Qualified",
    Email: `${name.toLowerCase()}@example.test`,
  });
  return { module: PARTNER_COMPANIES, id };
};
const contact = async (service: Service, of: { module: string; id: string }, name: string) => {
  const { id } = await service.create(PARTNER_CONTACTS, {
    Partner_Company: of,
    First_Name: "A",
    Last_Name: name,
    Email: `${name.toLowerCase()}@example.test`,
  });
  return { module: PARTNER_CONTACTS, id };
};
const registration = (of: { module: string; id: string }) => ({
  Registration_Name: "New deal",
  Partner_Company: of,
  Customer_Type: "New Customer",
  Customer_Company: "Customer",
  Email: "customer@example.test",
  Closing_Date: "2027-01-31",
});

describe("partners", () => {
  it("keeps a contact in a partner company and names it from both parts of its name", async () => {
    const service = make();
    await expect(
      service.create(PARTNER_CONTACTS, { Last_Name: "Alone", Email: "a@example.test" }),
    ).rejects.toMatchObject({ fieldErrors: { Partner_Company: expect.any(Array) } });
    const north = await company(service, "North");
    const person = await contact(service, north, "Person");
    expect((await service.get(PARTNER_CONTACTS, person.id)).fields.Full_Name).toBe("A Person");
  });

  it("takes only a contact of the company itself as its primary contact", async () => {
    const service = make();
    const north = await company(service, "North");
    const south = await company(service, "South");
    const [own, foreign] = [
      await contact(service, north, "Own"),
      await contact(service, south, "Foreign"),
    ];
    await expect(
      service.update(PARTNER_COMPANIES, north.id, { Primary_Contact: foreign }),
    ).rejects.toMatchObject({ fieldErrors: { Primary_Contact: expect.any(Array) } });
    await service.update(PARTNER_COMPANIES, north.id, { Primary_Contact: own });
  });

  it("links leads, accounts and deals to a contact and the company that contact works for", async () => {
    const service = make();
    const north = await company(service, "North");
    const south = await company(service, "South");
    const person = await contact(service, north, "Person");
    const lead = await service.create("Leads", {
      Last_Name: "Lead",
      Company: "Customer",
      Partner_Contact: person,
    });
    expect(lead.fields.Partner_Company).toMatchObject(north);
    await expect(
      service.create("Accounts", {
        Account_Name: "Account",
        Partner_Company: south,
        Partner_Contact: person,
      }),
    ).rejects.toMatchObject({ fieldErrors: { Partner_Contact: expect.any(Array) } });
    // The company alone changes: the contact of the former one goes with it.
    const moved = await service.update("Leads", lead.id, { Partner_Company: south });
    expect(moved.fields.Partner_Contact ?? null).toBeNull();
  });

  it("carries the partner of a lead to its account and its deal", async () => {
    const service = make();
    const north = await company(service, "North");
    const lead = await service.create("Leads", {
      Last_Name: "Lead",
      Company: "Customer",
      Partner_Company: north,
    });
    const result = await service.convertLead(lead.id, {
      account: { create: { Account_Name: "Customer" } },
      contact: { create: { Last_Name: "Lead" } },
      deal: {
        create: { Deal_Name: "Deal", Stage: "Qualification", Closing_Date: "2027-01-31" },
      },
    });
    const converted = [
      await service.get("Accounts", result.accountId ?? ""),
      await service.get("Deals", result.dealId ?? ""),
    ];
    for (const { fields } of converted) expect(fields.Partner_Company).toMatchObject(north);
  });

  it("starts a registration under review and leaves its decision to the reviewers", async () => {
    const service = make();
    const north = await company(service, "North");
    const input = registration(north);
    const created = await service.create("Deal_Registrations", input);
    expect(created.fields.Status).toBe("Under Review");
    for (const field of ["Status", "Reject_Reason", "Registered_Deal", "Reviewed_By"])
      await expect(
        service.update("Deal_Registrations", created.id, { [field]: null }),
      ).rejects.toMatchObject({ fieldErrors: { [field]: expect.any(Array) } });
  });
});
