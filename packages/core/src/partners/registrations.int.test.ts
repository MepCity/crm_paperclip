import { describe, expect, it } from "vitest";
import { NotificationService } from "../notifications";
import type { PortalMail } from "../portals/mail";
import type { RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { DEFAULT_REGISTRATION_SETTINGS } from "./registration-model";
import { createPartnerRegistrations, registrationObserver } from "./registrations";

async function setup() {
  const { ctx: admin } = await createTestOrganization();
  const system = (ctx: OrgContext) =>
    createFixtureRecordService(ctx, { system: true, writeObserver: registrationObserver(ctx) });
  const records = system(admin);
  const mails: PortalMail[] = [];
  const registrations = createPartnerRegistrations({
    // What everyone may read here, apart from accounts for the reviewers of the last test.
    reader: (ctx) => system(ctx),
    writer: system,
    mailer: {
      resolveSender: async () => ({ address: "sender@example.test" }),
      deliver: async (_, mail) => {
        mails.push(mail);
      },
    },
    appUrl: "https://crm.example.test",
  });
  const company = (
    await records.create("Partner_Companies", {
      Partner_Company_Name: "North",
      Partner_Status: "Qualified",
      Email: "north@example.test",
    })
  ).id;
  const contact = (
    await records.create("Partner_Contacts", {
      Partner_Company: { module: "Partner_Companies", id: company },
      Last_Name: "Person",
      Email: "person@example.test",
    })
  ).id;
  const register = (extra: RecordInput = {}) =>
    records.create("Deal_Registrations", {
      Registration_Name: "Big deal",
      Partner_Company: { module: "Partner_Companies", id: company },
      Partner_Contact: { module: "Partner_Contacts", id: contact },
      Customer_Type: "New Customer",
      Customer_Company: "Acme Ltd. Şti.",
      Email: "buyer@acme.example",
      Phone: "+90 212 555 11 22",
      Amount: 5000,
      Closing_Date: "2027-01-31",
      Description: "Forty seats",
      ...extra,
    });
  const get = async (module: string, id: string) => (await records.get(module, id)).fields;
  return { admin, records, registrations, register, get, company, contact, mails };
}

describe("registered deals", () => {
  it("turns an approved one into an account and a deal of the partner", async () => {
    const { admin, registrations, register, get, company, contact } = await setup();
    const { id } = await register();
    const review = await registrations.review(admin, id);
    expect(review).toMatchObject({ customer: "Acme Ltd. Şti.", existing: false, conflicts: [] });
    const seen = review?.seen ?? "";
    const approval = { approve: true, accountId: null, comment: "Fine", seen } as const;
    await registrations.decide(admin, id, approval);
    const registration = await get("Deal_Registrations", id);
    expect(registration).toMatchObject({
      Status: "Approved",
      Review_Comment: "Fine",
      Reviewed_By: admin.userId,
      Reject_Reason: null,
    });
    const deal = await get("Deals", (registration.Registered_Deal as { id: string }).id);
    const partner = { Partner_Company: { id: company }, Partner_Contact: { id: contact } };
    expect(deal).toMatchObject({
      Deal_Name: "Big deal",
      Amount: 5000,
      Closing_Date: "2027-01-31",
      Stage: "Qualification",
      Description: "Forty seats",
      Account_Name: registration.Registered_Account,
      ...partner,
    });
    expect(
      await get("Accounts", (registration.Registered_Account as { id: string }).id),
    ).toMatchObject({ Account_Name: "Acme Ltd. Şti.", Phone: "+90 212 555 11 22", ...partner });
    // Once decided it stays decided, and there is nothing left to review.
    await expect(registrations.decide(admin, id, approval)).rejects.toMatchObject({
      code: "conflict",
    });
    expect(await registrations.review(admin, id)).toBeNull();
  });

  it("shows what is known about the customer and links the deal to its account", async () => {
    const { admin, records, registrations, register, get } = await setup();
    const account = (
      await records.create("Accounts", { Account_Name: "ACME", Phone: "(0212) 555 11 22" })
    ).id;
    const deal = (
      await records.create("Deals", {
        Deal_Name: "Old",
        Account_Name: { module: "Accounts", id: account },
        Stage: "Qualification",
        Closing_Date: "2027-01-31",
      })
    ).id;
    await records.create("Accounts", { Account_Name: "Somebody else" });
    const first = await register();
    const { id } = await register({ Customer_Type: "Existing Customer" });
    const review = await registrations.review(admin, id);
    expect(review?.conflicts.map(({ module, id, why }) => [module, id, why])).toEqual([
      ["Accounts", account, ["company", "phone"]],
      ["Deals", deal, ["company", "phone"]],
      ["Deal_Registrations", first.id, ["company", "email", "phone", "domain"]],
    ]);
    const seen = review?.seen ?? "";
    await expect(
      registrations.decide(admin, id, { approve: true, accountId: null, comment: "", seen }),
    ).rejects.toMatchObject({ fieldErrors: { account: ["required"] } });
    await registrations.decide(admin, id, {
      approve: true,
      accountId: account,
      comment: "",
      seen,
    });
    const { Registered_Deal, Registered_Account } = await get("Deal_Registrations", id);
    expect(Registered_Account).toMatchObject({ id: account, name: "ACME" });
    const made = await get("Deals", (Registered_Deal as { id: string }).id);
    expect(made.Account_Name).toMatchObject({ id: account });
    // The account was there before the partner; it does not become the partner's.
    expect((await get("Accounts", account)).Partner_Company ?? null).toBeNull();
  });

  it("rejects with a reason, and never decides about something that was changed since", async () => {
    const { admin, records, registrations, register, get } = await setup();
    const { id } = await register();
    const old = (await registrations.review(admin, id))?.seen ?? "";
    await new Promise((resolve) => setTimeout(resolve, 5));
    await records.update("Deal_Registrations", id, { Amount: 1 });
    const reject = { approve: false, reason: "Other", comment: "No", seen: old } as const;
    await expect(registrations.decide(admin, id, reject)).rejects.toMatchObject({
      code: "conflict",
    });
    const seen = (await registrations.review(admin, id))?.seen ?? "";
    await expect(
      registrations.decide(admin, id, { ...reject, reason: "Because", seen }),
    ).rejects.toMatchObject({ fieldErrors: { reason: ["required"] } });
    await registrations.decide(admin, id, { ...reject, seen });
    expect(await get("Deal_Registrations", id)).toMatchObject({
      Status: "Rejected",
      Reject_Reason: "Other",
      Registered_Deal: null,
    });
  });

  it("makes one deal when two reviewers approve at once", async () => {
    const { admin, records, registrations, register } = await setup();
    const { id } = await register();
    const seen = (await registrations.review(admin, id))?.seen ?? "";
    const deals = async () => (await records.readAll("Deals", { fields: ["Deal_Name"] })).length;
    const before = await deals();
    const both = await Promise.allSettled(
      [1, 2].map(() =>
        registrations.decide(admin, id, { approve: true, accountId: null, comment: "", seen }),
      ),
    );
    expect(both.map((one) => one.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await deals()).toBe(before + 1);
  });

  it("is decided by the chosen reviewers, who alone are told about it", async () => {
    const { admin, registrations, register } = await setup();
    const reviewer = (await addAccessTestMember(admin)).ctx;
    const other = (await addAccessTestMember(admin)).ctx;
    const settings = { ...DEFAULT_REGISTRATION_SETTINGS, reviewers: [reviewer.userId] };
    await expect(registrations.saveSettings(other, settings)).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(
      registrations.saveSettings(admin, {
        ...settings,
        mapping: { ...settings.mapping, Deals: { Deal_Name: "Registration_Name" } },
      }),
    ).rejects.toMatchObject({ fieldErrors: { "mapping.Deals.Closing_Date": ["required"] } });
    await expect(
      registrations.saveSettings(admin, {
        ...settings,
        mapping: { ...settings.mapping, Accounts: { Account_Name: "Closing_Date" } },
      }),
    ).rejects.toMatchObject({ fieldErrors: { "mapping.Accounts.Account_Name": ["invalid"] } });
    await registrations.saveSettings(admin, settings);
    const { id } = await register();
    const bell = async (ctx: OrgContext) =>
      (await new NotificationService().list(ctx)).items.filter(
        (one) => one.kind === "deal_registration" && one.subject.recordId === id,
      ).length;
    expect([await bell(reviewer), await bell(other)]).toEqual([1, 0]);
    expect(await registrations.review(other, id)).toBeNull();
    const seen = (await registrations.review(reviewer, id))?.seen ?? "";
    const reject = { approve: false, reason: "Other", comment: "", seen } as const;
    await expect(registrations.decide(other, id, reject)).rejects.toMatchObject({
      code: "permission_denied",
    });
    await registrations.decide(reviewer, id, reject);
  });

  it("takes a decision from the organization alone", async () => {
    const { admin, register } = await setup();
    const { id, fields } = await register();
    const member = createFixtureRecordService(admin, {});
    await expect(
      member.decideRegistration(id, {
        seen: String(fields.Modified_Time),
        comment: "",
        reason: "Other",
      }),
    ).rejects.toMatchObject({ code: "permission_denied" });
  });
});
