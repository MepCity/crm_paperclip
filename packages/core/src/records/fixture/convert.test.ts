import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ValidationError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import { createFixtureRecordService } from ".";

const make = (options?: Parameters<typeof createFixtureRecordService>[1]) => {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "test",
    orgName: "Test",
    userId: "admin",
    role: "admin",
  };
  return createFixtureRecordService(ctx, options);
};
const events = async (service: ReturnType<typeof make>, module: string, id: string) =>
  (await service.history.list(module, id, { perPage: 100 })).events;

describe("convertLead", () => {
  it("records one correlated operation: converted source, created and reused targets", async () => {
    const service = make();
    const lead = await service.create("Leads", { Last_Name: "Convert", Company: "Example" });
    const account = await service.create("Accounts", { Account_Name: "Existing" });
    const result = await service.convertLead(lead.id, {
      account: { reuseId: account.id, update: { Phone: "555-0100" } },
      contact: { create: { Last_Name: "Convert" } },
      deal: {
        create: {
          Deal_Name: "Convert deal",
          Stage: "Qualification",
          Closing_Date: "2026-12-31",
          Account_Name: { module: "Accounts", id: account.id },
        },
      },
    });
    expect(result.accountId).toBe(account.id);
    const read = await service.get("Leads", lead.id);
    expect(read.fields.Converted__s).toBe(true);
    expect(read.fields.Converted_Contact).toMatchObject({
      module: "Contacts",
      id: result.contactId,
    });

    const [converted] = (await events(service, "Leads", lead.id)).filter(
      (event) => event.kind === "record_converted",
    );
    expect(converted).toBeDefined();
    const op = converted?.operationId;
    const contact = (await events(service, "Contacts", result.contactId as string)).find(
      (event) => event.operationId === op && event.subject.module === "Contacts",
    );
    const deal = (await events(service, "Deals", result.dealId as string)).find(
      (event) => event.operationId === op && event.subject.module === "Deals",
    );
    const onAccount = (await events(service, "Accounts", account.id)).filter(
      (event) => event.operationId === op,
    );
    const reused = onAccount.find((event) => event.subject.recordId === account.id);
    expect(contact?.kind).toBe("record_created");
    expect(deal?.kind).toBe("record_created");
    expect(reused?.kind).toBe("fields_updated");
    expect(reused?.changes.map((change) => change.apiName)).toEqual(["Phone"]);
    // The account's timeline also lists what the conversion made under it.
    expect(
      onAccount
        .filter((event) => event.kind === "related_record_added")
        .map((event) => event.subject.recordId)
        .sort(),
    ).toEqual([result.contactId, result.dealId].sort());
    expect((await events(service, "Leads", lead.id)).some((e) => e.kind === "record_deleted")).toBe(
      false,
    );
  });

  it("adds only the new contact to a reused target without real changes", async () => {
    const service = make();
    const lead = await service.create("Leads", { Last_Name: "Reuse", Company: "Example" });
    const account = await service.create("Accounts", { Account_Name: "Quiet" });
    const before = (await events(service, "Accounts", account.id)).length;
    const result = await service.convertLead(lead.id, {
      account: { reuseId: account.id },
      contact: { create: { Last_Name: "Reuse" } },
    });
    const after = await events(service, "Accounts", account.id);
    expect(after.length).toBe(before + 1);
    expect(after[0]).toMatchObject({
      kind: "related_record_added",
      subject: { module: "Contacts", recordId: result.contactId },
    });
  });

  it("rolls back every write and history event on failure", async () => {
    let fail = false;
    const service = make({
      beforeHistoryAppend() {
        if (fail) throw new Error("boom");
      },
    });
    const lead = await service.create("Leads", { Last_Name: "Rollback", Company: "Example" });
    const before = (await events(service, "Leads", lead.id)).length;
    fail = true;
    await expect(
      service.convertLead(lead.id, { contact: { create: { Last_Name: "Rollback" } } }),
    ).rejects.toThrow("boom");
    fail = false;
    const read = await service.get("Leads", lead.id);
    expect(read.fields.Converted__s).not.toBe(true);
    expect(read.fields.Converted_Contact ?? null).toBeNull();
    expect((await events(service, "Leads", lead.id)).length).toBe(before);
  });

  it("rejects an already converted lead", async () => {
    const service = make();
    const lead = await service.create("Leads", { Last_Name: "Twice", Company: "Example" });
    await service.convertLead(lead.id, { contact: { create: { Last_Name: "Twice" } } });
    await expect(
      service.convertLead(lead.id, { contact: { create: { Last_Name: "Twice" } } }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("carries mapped lead values, explicit input wins, and links the targets", async () => {
    const service = make();
    const lead = await service.create("Leads", {
      Last_Name: "Mapped",
      First_Name: "Ann",
      Company: "Mapped Co",
      Email: "ann@example.com",
      Phone: "555-0101",
      Website: "https://example.com",
    });
    const result = await service.convertLead(lead.id, {
      account: { create: { Phone: "555-9999" } },
      contact: { create: {} },
      deal: {
        create: { Deal_Name: "Mapped deal", Stage: "Qualification", Closing_Date: "2026-12-01" },
      },
    });
    const account = await service.get("Accounts", result.accountId as string);
    expect(account.fields).toMatchObject({
      Account_Name: "Mapped Co",
      Website: "https://example.com",
      Phone: "555-9999",
    });
    const contact = await service.get("Contacts", result.contactId as string);
    expect(contact.fields).toMatchObject({
      Last_Name: "Mapped",
      Email: "ann@example.com",
      Phone: "555-0101",
      Account_Name: { module: "Accounts", id: result.accountId },
    });
    const deal = await service.get("Deals", result.dealId as string);
    expect(deal.fields).toMatchObject({
      Account_Name: { module: "Accounts", id: result.accountId },
      Contact_Name: { module: "Contacts", id: result.contactId },
    });
  });

  it("rejects a conversion without a contact target", async () => {
    const service = make();
    const lead = await service.create("Leads", { Last_Name: "NoContact", Company: "Example" });
    await expect(
      service.convertLead(lead.id, { account: { create: { Account_Name: "X" } } }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("rejects an invalid owner or reference without writing anything", async () => {
    const service = make();
    const lead = await service.create("Leads", { Last_Name: "Invalid", Company: "Example" });
    await expect(
      service.convertLead(lead.id, { contact: { create: { Owner: "stranger" } } }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      service.convertLead(lead.id, {
        contact: { create: {} },
        deal: {
          create: {
            Deal_Name: "Bad",
            Stage: "Qualification",
            Account_Name: { module: "Accounts", id: "missing" },
          },
        },
      }),
    ).rejects.toBeDefined();
    const read = await service.get("Leads", lead.id);
    expect(read.fields.Converted__s).not.toBe(true);
    expect(read.fields.Converted_Contact ?? null).toBeNull();
  });
});

describe("convertLead related data", () => {
  const ref = (module: string, id: string) => ({ module, id });
  const from = new Date(Date.now() + 86_400_000).toISOString();
  const to = new Date(Date.now() + 90_000_000).toISOString();

  async function leadWithRelations(service: ReturnType<typeof make>) {
    const lead = await service.create("Leads", {
      Last_Name: "Related",
      Company: "Related Co",
      Country: "Türkiye",
    });
    const who = ref("Leads", lead.id);
    const note = await service.create("Notes", { Note_Content: "Call back", Parent_Id: who });
    const file = await service.create("Attachments", {
      File_Name: "https://example.com/offer",
      $type: "link",
      $link_url: "https://example.com/offer",
      Size: "0",
      Parent_Id: who,
    });
    const open = await service.create("Tasks", { Subject: "Open", Who_Id: who });
    const closed = await service.create("Tasks", {
      Subject: "Closed",
      Status: "Completed",
      Who_Id: who,
    });
    const meeting = await service.create("Events", {
      Event_Title: "Demo",
      Meeting_Venue__s: "In-office",
      Start_DateTime: from,
      End_DateTime: to,
      Participants: [{ type: "lead", id: lead.id, name: "Related", email: null }],
    });
    const campaign = await service.create("Campaigns", { Campaign_Name: "Fair", Type: "Email" });
    const member = await service.create("Campaign_Members", {
      Campaign: ref("Campaigns", campaign.id),
      Lead: who,
    });
    const tag = await service.tags.createTag("Leads", { name: "VIP", color: null });
    await service.tags.addTags("Leads", lead.id, [tag.id]);
    return { lead, note, file, open, closed, meeting, campaign, member };
  }
  const deal = {
    create: { Deal_Name: "Related deal", Stage: "Qualification", Closing_Date: "2026-12-31" },
  };

  it("moves notes, files, activities and campaign rows once and copies tags", async () => {
    const service = make();
    const made = await leadWithRelations(service);
    const counts = async () =>
      Promise.all(
        ["Notes", "Attachments", "Tasks", "Events", "Campaign_Members"].map(async (module) => {
          const view = (await service.listViews(module))[0];
          return service.count(module, { viewId: view?.id ?? "" });
        }),
      );
    const before = await counts();
    const result = await service.convertLead(made.lead.id, {
      account: { create: {} },
      contact: { create: {} },
      deal,
      contactRole: "Evaluator",
    });
    expect(await counts()).toEqual(before);
    const contact = ref("Contacts", result.contactId as string);
    for (const [module, id] of [
      ["Notes", made.note.id],
      ["Attachments", made.file.id],
    ] as const)
      expect((await service.get(module, id)).fields.Parent_Id).toMatchObject(contact);
    for (const task of [made.open, made.closed]) {
      const { fields } = await service.get("Tasks", task.id);
      expect(fields.Who_Id).toMatchObject(contact);
      expect(fields.What_Id).toMatchObject(ref("Deals", result.dealId as string));
    }
    expect((await service.get("Events", made.meeting.id)).fields.Participants).toMatchObject([
      { type: "contact", id: result.contactId },
    ]);
    const member = await service.get("Campaign_Members", made.member.id);
    expect(member.fields).toMatchObject({ Lead: null, Contact: contact });
    for (const [module, id] of [
      ["Accounts", result.accountId],
      ["Contacts", result.contactId],
      ["Deals", result.dealId],
    ] as const)
      expect((await service.tags.listRecordTags(module, id as string)).map((t) => t.name)).toEqual([
        "VIP",
      ]);
    const roles = await service.list("Contact_Roles", {
      viewId: (await service.listViews("Contact_Roles"))[0]?.id ?? "",
      page: 1,
      perPage: 100,
      filters: {
        field: "Deal",
        comparator: "equal",
        value: ref("Deals", result.dealId as string),
      } as never,
    });
    expect(roles.records.map((row) => row.fields.Contact_Role)).toEqual(["Evaluator"]);
    expect(
      (await events(service, "Contacts", result.contactId as string)).some(
        (event) => event.kind === "note_added",
      ),
    ).toBe(true);
  });

  it("relates activities to the account without a deal and keeps an existing relation", async () => {
    const service = make();
    const made = await leadWithRelations(service);
    const kept = await service.create("Tasks", {
      Subject: "Kept",
      Who_Id: ref("Leads", made.lead.id),
      What_Id: ref("Campaigns", made.campaign.id),
    });
    const result = await service.convertLead(made.lead.id, {
      account: { create: {} },
      contact: { create: {} },
    });
    expect((await service.get("Tasks", made.open.id)).fields.What_Id).toMatchObject(
      ref("Accounts", result.accountId as string),
    );
    expect((await service.get("Tasks", kept.id)).fields.What_Id).toMatchObject(
      ref("Campaigns", made.campaign.id),
    );
  });

  it("does not duplicate a campaign membership or tag of a reused contact", async () => {
    const service = make();
    const made = await leadWithRelations(service);
    const contact = await service.create("Contacts", { Last_Name: "Known" });
    await service.create("Campaign_Members", {
      Campaign: ref("Campaigns", made.campaign.id),
      Contact: ref("Contacts", contact.id),
    });
    const tag = await service.tags.createTag("Contacts", { name: "vip", color: null });
    await service.tags.addTags("Contacts", contact.id, [tag.id]);
    await service.convertLead(made.lead.id, { contact: { reuseId: contact.id } });
    await expect(service.get("Campaign_Members", made.member.id)).rejects.toThrow();
    expect((await service.tags.listRecordTags("Contacts", contact.id)).map((t) => t.id)).toEqual([
      tag.id,
    ]);
  });

  it("leaves every related row on the lead when the conversion fails", async () => {
    const service = make();
    const made = await leadWithRelations(service);
    await expect(
      service.convertLead(made.lead.id, { contact: { create: {} }, deal, contactRole: "Nobody" }),
    ).rejects.toBeInstanceOf(ValidationError);
    const lead = ref("Leads", made.lead.id);
    expect((await service.get("Notes", made.note.id)).fields.Parent_Id).toMatchObject(lead);
    expect((await service.get("Tasks", made.open.id)).fields.Who_Id).toMatchObject(lead);
    expect((await service.get("Leads", made.lead.id)).fields.Converted__s).not.toBe(true);
  });

  it("lets exactly one of two parallel conversions through", async () => {
    const service = make();
    const { lead } = await leadWithRelations(service);
    const count = async () =>
      service.count("Contacts", { viewId: (await service.listViews("Contacts"))[0]?.id ?? "" });
    const before = await count();
    const results = await Promise.allSettled(
      [1, 2].map(() =>
        service.convertLead(lead.id, { account: { create: {} }, contact: { create: {} } }),
      ),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(await count()).toBe(before + 1);
  });

  it("closes the converted lead for edits, tags and new related records", async () => {
    const service = make();
    const { lead } = await leadWithRelations(service);
    await service.convertLead(lead.id, { contact: { create: {} } });
    const message = /converted/;
    await expect(service.update("Leads", lead.id, { City: "Izmir" })).rejects.toThrow(message);
    await expect(service.massUpdate("Leads", [lead.id], { Rating: "Active" })).rejects.toThrow(
      message,
    );
    await expect(service.changeOwner("Leads", [lead.id], "admin")).rejects.toThrow(message);
    await expect(
      service.create("Notes", { Note_Content: "Late", Parent_Id: ref("Leads", lead.id) }),
    ).rejects.toThrow(message);
    await expect(
      service.create("Tasks", { Subject: "Late", Who_Id: ref("Leads", lead.id) }),
    ).rejects.toThrow(message);
  });
  it("records the days the lead took to convert on the lead and the new deal", async () => {
    let now = new Date("2026-12-01T09:00:00.000Z");
    const service = make({ now: () => now });
    const lead = await service.create("Leads", { Last_Name: "Slow", Company: "Slow Co" });
    now = new Date("2026-12-06T15:00:00.000Z");
    const result = await service.convertLead(lead.id, {
      account: { create: {} },
      contact: { create: {} },
      deal: {
        create: { Deal_Name: "Slow deal", Closing_Date: "2027-01-10", Stage: "Qualification" },
      },
    });
    expect((await service.get("Leads", lead.id)).fields.Lead_Conversion_Time).toBe(5);
    const deal = await service.get("Deals", result.dealId as string);
    expect(deal.fields.Lead_Conversion_Time).toBe(5);
    expect(deal.fields.Overall_Sales_Duration).toBe(
      (deal.fields.Sales_Cycle_Duration as number) + 5,
    );
  });
});
