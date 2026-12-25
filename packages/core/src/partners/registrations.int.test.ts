import { describe, expect, it } from "vitest";
import { cloneProfile, listProfiles, putFieldPermissions } from "../access";
import { addTestFields, fieldBase } from "../customization/test-fields";
import { maskingSettings, saveMaskingSettings } from "../masking";
import { NO_MASKING } from "../masking/model";
import { NotificationService } from "../notifications";
import type { PortalMail } from "../portals/mail";
import type { RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import { CurrencyService } from "../records/fixture/currency-service";
import { listMemberIds, removeMember } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization, installTestApps } from "../testing";
import { DEFAULT_REGISTRATION_SETTINGS } from "./registration-model";
import { createPartnerRegistrations, registrationObserver } from "./registrations";

async function setup() {
  const { ctx: admin } = await createTestOrganization();
  await installTestApps(admin, "prm");
  const system = (ctx: OrgContext) =>
    createFixtureRecordService(ctx, {
      system: true,
      listMemberIds: () => listMemberIds(ctx.orgId),
      writeObserver: registrationObserver(ctx),
    });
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
  const register = (extra: RecordInput = {}, by: Pick<typeof records, "create"> = records) =>
    by.create("Deal_Registrations", {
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

  it("copies a masked field only to one that is masked for the same people", async () => {
    const { admin, registrations } = await setup();
    const { revision, ...none } = NO_MASKING;
    const rule = { style: "full" as const, count: null, profiles: [] };
    const save = async (fields: Record<string, Record<string, typeof rule>>) =>
      saveMaskingSettings(
        admin,
        { ...none, enabled: true, fields },
        (await maskingSettings(admin)).revision,
      );
    expect(revision).toBe(0);
    const Deal_Registrations = { Amount: rule };
    await expect(save({ Deal_Registrations })).rejects.toMatchObject({
      fieldErrorTexts: { "Deal_Registrations.Amount": [{ key: "maskingCopyRegistration" }] },
    });
    await save({ Deal_Registrations, Deals: { Amount: rule } });
    const mapping = {
      ...DEFAULT_REGISTRATION_SETTINGS.mapping,
      Accounts: { Account_Name: "Customer_Company", Annual_Revenue: "Amount" },
    };
    await expect(
      registrations.saveSettings(admin, { ...DEFAULT_REGISTRATION_SETTINGS, mapping }),
    ).rejects.toMatchObject({ fieldErrors: { "mapping.Accounts.Annual_Revenue": ["masked"] } });
  });

  it("names no hidden field to a reviewer whose approval is refused", async () => {
    const { admin, registrations, register } = await setup();
    await addTestFields(admin, "Deals", [
      {
        ...{ ...fieldBase, massUpdate: false, required: true, maxLength: 20 },
        ...{ apiName: "Secret_Grade", label: "Secret", dataType: "text" },
      },
    ]);
    const source = (await listProfiles(admin)).find(({ kind }) => kind === "administrator");
    const profile = await cloneProfile(admin, { sourceProfileId: source?.id ?? "", name: "Deals" });
    await putFieldPermissions(admin, {
      ...{ profileId: profile.id, module: "Deals" },
      fields: [{ field: "Secret_Grade", access: "hidden" }],
    });
    const { ctx: reviewer } = await addAccessTestMember(admin, { profile: profile.id });
    await registrations.saveSettings(admin, {
      ...DEFAULT_REGISTRATION_SETTINGS,
      reviewers: [reviewer.userId],
    });
    const { id } = await register();
    const seen = (await registrations.review(admin, id))?.seen ?? "";
    const refusal = (who: OrgContext) =>
      registrations.decide(who, id, { approve: true, accountId: null, comment: "", seen }).then(
        () => ({}),
        ({ fieldErrors, messageKey }) => ({ names: Object.keys(fieldErrors), messageKey }),
      );
    expect(await refusal(admin)).toMatchObject({ names: ["Secret_Grade"] });
    expect(await refusal(reviewer)).toEqual({ names: [], messageKey: "unseenFieldMissing" });
  });

  it("follows the first of an approval and a rejection at once, and does nothing for the other", async () => {
    const { admin, records, registrations, register, get } = await setup();
    const rival = (await addAccessTestMember(admin)).ctx;
    await registrations.saveSettings(admin, {
      ...DEFAULT_REGISTRATION_SETTINGS,
      reviewers: [rival.userId],
    });
    const count = async (module: string) =>
      (await records.readAll(module, { fields: ["Owner"] })).length;
    for (const approvesFirst of [true, false]) {
      const { id } = await register();
      const seen = (await registrations.review(admin, id))?.seen ?? "";
      const [deals, accounts] = [await count("Deals"), await count("Accounts")];
      const approve = () =>
        registrations.decide(admin, id, { approve: true, accountId: null, comment: "", seen });
      const reject = () =>
        registrations.decide(rival, id, { approve: false, reason: "Other", comment: "", seen });
      const both = await Promise.allSettled(
        (approvesFirst ? [approve, reject] : [reject, approve]).map((one) => one()),
      );
      expect(both.map((one) => one.status).sort()).toEqual(["fulfilled", "rejected"]);
      const lost = both.find((one) => one.status === "rejected") as PromiseRejectedResult;
      expect(lost.reason).toMatchObject({ code: "conflict" });
      const { Status, Registered_Deal, Reject_Reason } = await get("Deal_Registrations", id);
      const approved = Status === "Approved";
      expect([Boolean(Registered_Deal), Reject_Reason]).toEqual([
        approved,
        approved ? null : "Other",
      ]);
      const more = approved ? 1 : 0;
      expect([await count("Deals"), await count("Accounts")]).toEqual([
        deals + more,
        accounts + more,
      ]);
    }
  });

  it("goes on without reviewers and owners who have left", async () => {
    const { admin, records, registrations, register, get, company } = await setup();
    const [reviewer, seller, manager] = [
      (await addAccessTestMember(admin)).ctx.userId,
      (await addAccessTestMember(admin)).ctx.userId,
      (await addAccessTestMember(admin)).ctx.userId,
    ];
    await registrations.saveSettings(admin, {
      ...DEFAULT_REGISTRATION_SETTINGS,
      reviewers: [reviewer],
    });
    await records.update("Partner_Companies", company, { Owner: manager });
    const first = await register({ Owner: seller });
    const second = await register({ Owner: seller, Registration_Name: "Second" });
    await removeMember(admin, { userId: reviewer });
    await removeMember(admin, { userId: seller });

    const portal = createFixtureRecordService(admin, {
      system: true,
      writeObserver: registrationObserver(admin, { portal: true }),
    });
    const { id } = await register({ Registration_Name: "Third" }, portal);
    const told = (await new NotificationService().list(admin)).items.filter(
      (one) => one.kind === "deal_registration" && one.subject.recordId === id,
    );
    expect(told, "those who may always decide hear of it").toHaveLength(1);
    // The form opens without who left, so it can be saved again.
    const { settings } = await registrations.settings(admin);
    expect(settings.reviewers).toEqual([]);
    await registrations.saveSettings(admin, settings);

    const owners = async (registration: string) => {
      const seen = (await registrations.review(admin, registration))?.seen ?? "";
      await registrations.decide(admin, registration, {
        approve: true,
        accountId: null,
        comment: "",
        seen,
      });
      const { Registered_Deal, Registered_Account } = await get("Deal_Registrations", registration);
      return [
        (await get("Deals", (Registered_Deal as { id: string }).id)).Owner,
        (await get("Accounts", (Registered_Account as { id: string }).id)).Owner,
      ];
    };
    // The owner of the partner looks after it now; without that one, who decides.
    expect(await owners(first.id)).toEqual([manager, manager]);
    await removeMember(admin, { userId: manager });
    expect(await owners(second.id)).toEqual([admin.userId, admin.userId]);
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

  it("decides although the partner contact went to another company or is gone", async () => {
    const { admin, records, registrations, register, get, company, contact, mails } = await setup();
    const other = (
      await records.create("Partner_Companies", {
        Partner_Company_Name: "East",
        Partner_Status: "Qualified",
        Email: "east@example.test",
      })
    ).id;
    const approve = async (id: string) => {
      const seen = (await registrations.review(admin, id))?.seen ?? "";
      await registrations.decide(admin, id, { approve: true, accountId: null, comment: "", seen });
      const { Registered_Deal } = await get("Deal_Registrations", id);
      return get("Deals", (Registered_Deal as { id: string }).id);
    };
    const [moved, gone] = [await register(), await register()];
    await records.update("Partner_Contacts", contact, {
      Partner_Company: { module: "Partner_Companies", id: other },
    });
    expect(await approve(moved.id)).toMatchObject({
      Partner_Company: { id: company },
      Partner_Contact: null,
    });
    await records.delete("Partner_Contacts", [contact]);
    expect(await approve(gone.id)).toMatchObject({
      Partner_Company: { id: company },
      Partner_Contact: null,
    });
    expect(mails).toEqual([]);
  });

  it("lets records of a contact that moved be saved and converted", async () => {
    const { records, get, company, contact } = await setup();
    const partner = {
      Partner_Company: { module: "Partner_Companies", id: company },
      Partner_Contact: { module: "Partner_Contacts", id: contact },
    };
    const lead = (await records.create("Leads", { Last_Name: "L", Company: "C", ...partner })).id;
    const other = (
      await records.create("Partner_Companies", {
        Partner_Company_Name: "East",
        Partner_Status: "Qualified",
        Email: "east@example.test",
      })
    ).id;
    await records.update("Partner_Contacts", contact, {
      Partner_Company: { module: "Partner_Companies", id: other },
    });
    // The edit form sends every field, changed or not.
    await records.update("Leads", lead, { Company: "D", ...partner });
    expect(await get("Leads", lead)).toMatchObject({
      Company: "D",
      Partner_Contact: { id: contact },
    });
    await expect(
      records.update("Leads", lead, {
        Partner_Company: { module: "Partner_Companies", id: company },
        Partner_Contact: null,
      }),
    ).resolves.toBeTruthy();
    await expect(records.update("Leads", lead, partner)).rejects.toMatchObject({
      code: "validation",
    });
    const second = await records.create("Leads", {
      Last_Name: "M",
      Company: "C",
      Partner_Company: { module: "Partner_Companies", id: other },
      Partner_Contact: { module: "Partner_Contacts", id: contact },
    });
    await records.update("Partner_Contacts", contact, {
      Partner_Company: { module: "Partner_Companies", id: company },
    });
    const { accountId } = await records.convertLead(second.id, {
      account: { create: {} },
      contact: { create: {} },
    } as never);
    expect(await get("Accounts", String(accountId))).toMatchObject({
      Partner_Company: { id: other },
      Partner_Contact: null,
    });
  });

  it("tells a reviewer no field that is hidden from them", async () => {
    const { admin, records, register } = await setup();
    const { id } = await register({ Customer_Type: "Existing Customer" });
    const registrations = createPartnerRegistrations({
      reader: () => ({
        list: records.list,
        get: async (module, recordId) => {
          const { Customer_Company: _, ...fields } = (await records.get(module, recordId)).fields;
          return { id: recordId, fields };
        },
      }),
      writer: () => records,
      mailer: { resolveSender: async () => null, deliver: async () => {} },
      appUrl: "https://crm.example.test",
    });
    expect(await registrations.review(admin, id)).toMatchObject({ customer: "", existing: true });
  });

  it("keeps the currency of a registered amount", async () => {
    const { admin, registrations, register, get } = await setup();
    const currencies = new CurrencyService(admin);
    const look = { prefixSymbol: true, decimalPlaces: 2 };
    await currencies.confirmHome({ isoCode: "TRY", symbol: "TL", ...look });
    await currencies.add({
      isoCode: "USD",
      symbol: "$",
      ...look,
      exchangeRate: 40,
      isActive: true,
    });
    const { id } = await register({ Currency: "USD" });
    const seen = (await registrations.review(admin, id))?.seen ?? "";
    await registrations.decide(admin, id, { approve: true, accountId: null, comment: "", seen });
    const { Registered_Deal } = await get("Deal_Registrations", id);
    expect(await get("Deals", (Registered_Deal as { id: string }).id)).toMatchObject({
      Amount: 5000,
      Currency: "USD",
    });
  });
});
