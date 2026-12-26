import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { AccessSnapshot } from "../../access";
import {
  administratorPermissions,
  buildAccessSnapshot,
  type ProfilePermissions,
  standardPermissions,
} from "../../access";
import { ConflictError, ForbiddenError, RecordLockedError, ValidationError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { Criteria, RecordData } from "../contract";
import type { LockingInput } from "../locking";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from ".";
import { ScoringService } from "./scoring-service";

const context = (orgId: string, userId = "admin"): OrgContext => ({
  orgId,
  orgSlug: "test",
  orgName: "Test",
  userId,
  role: userId === "admin" ? "admin" : "member",
});
const MEMBERS = ["admin", "member", "clerk"];

/** Everybody sees and edits every record; the administrator and the others by profile. */
function snapshot(
  orgId: string,
  userId: string,
  change?: (permissions: ProfilePermissions) => void,
): AccessSnapshot {
  const administrator = userId === "admin";
  const permissions = administrator ? administratorPermissions() : standardPermissions();
  change?.(permissions);
  return buildAccessSnapshot({
    orgId,
    userId,
    version: 1,
    profile: {
      id: `profile-${userId}`,
      kind: administrator ? "administrator" : "standard",
      permissions,
    },
    fieldRows: [],
    roles: [{ id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false }],
    members: MEMBERS.map((id) => ({ userId: id, roleId: "r", profileId: `profile-${id}` })),
    groupMembers: [],
    defaults: ["Leads", "Contacts", "Accounts", "Deals"].map((module) => ({
      module: module as "Leads",
      level: "public_read_write_delete",
    })),
    rules: [],
  });
}

function organization() {
  const orgId = randomUUID();
  const as = (
    userId: string,
    options: FixtureRecordServiceOptions = {},
    change?: (permissions: ProfilePermissions) => void,
  ) =>
    createFixtureRecordService(context(orgId, userId), {
      access: async () => snapshot(orgId, userId, change),
      listMemberIds: async () => MEMBERS,
      listProfileIds: async () => MEMBERS.map((id) => `profile-${id}`),
      ...options,
    });
  return { orgId, as, admin: as("admin"), member: as("member"), clerk: as("clerk") };
}
type Service = ReturnType<typeof organization>["admin"];

const inBerlin: Criteria = { field: "City", comparator: "equal", value: "Berlin" };
const config = (input: Partial<LockingInput> = {}): LockingInput => ({
  manual: true,
  automatic: false,
  rules: [],
  exemptProfiles: [],
  restrictedActions: ["edit"],
  editableFields: [],
  ...input,
});
const automatic = (input: Partial<LockingInput> = {}) =>
  config({ automatic: true, rules: [{ name: "Berlin", criteria: inBerlin }], ...input });
const lead = (service: Service, fields: Record<string, string> = {}) =>
  service.create("Leads", { Last_Name: "Lead", Company: "Example", ...fields });
const locked = async (service: Service, record: RecordData, module = "Leads") =>
  (await service.get(module, record.id)).fields.Locked__s;
const configured = async (service: Service) => (await service.locking.setup("Leads")).configuration;
const refused = (work: Promise<unknown>) => expect(work).rejects.toBeInstanceOf(RecordLockedError);

describe("record locking configuration", () => {
  it("reads the days of its rules in the organization's zone, whoever asks", async () => {
    const { admin, orgId } = organization();
    const criteria: Criteria = { field: "Created_Time", comparator: "equal", value: "2026-11-30" };
    await admin.locking.configure("Leads", automatic({ rules: [{ name: "Day", criteria }] }));
    // Still 30 November in New York, already 1 December in Tokyo.
    const now = () => new Date("2026-12-01T02:00:00.000Z");
    const zones = { timeZone: "Asia/Tokyo", orgTimeZone: "America/New_York" };
    const far = createFixtureRecordService({ ...context(orgId), ...zones }, { system: true, now });
    const { id } = await lead(far as Service);
    expect((await far.get("Leads", id)).fields.Locked__s).toBe(true);
  });

  it("is read, replaced and removed by whoever customizes modules, for one organization", async () => {
    const { admin, member, as } = organization();
    expect(await configured(admin)).toBeNull();
    const saved = await admin.locking.configure("Leads", automatic({ editableFields: ["Phone"] }));
    expect(saved.rules[0]).toMatchObject({ id: expect.any(String), name: "Berlin" });
    expect(await configured(admin)).toEqual(saved);
    // A known rule keeps its identity, an invented id does not.
    const again = await admin.locking.configure("Leads", {
      ...saved,
      rules: [...saved.rules, { id: "mine", name: "Second", criteria: inBerlin }],
    });
    expect(again.rules[0]?.id).toBe(saved.rules[0]?.id);
    expect(again.rules[1]?.id).not.toBe("mine");
    for (const work of [
      () => member.locking.setup("Leads"),
      () => member.locking.configure("Leads", config()),
      () => member.locking.remove("Leads"),
    ])
      await expect(work()).rejects.toBeInstanceOf(ForbiddenError);
    const customizer = as("member", {}, (permissions) => {
      permissions.admin.moduleCustomization = true;
    });
    expect(await configured(customizer)).toEqual(again);
    expect(await configured(organization().admin)).toBeNull();
    await admin.locking.remove("Leads");
    expect(await configured(admin)).toBeNull();
  });

  it.each<[string, Partial<LockingInput>, string]>([
    ["no way to lock", { manual: false }, "lockMethodMissing"],
    ["automatic without a rule", { automatic: true }, "lockRuleMissing"],
    ["a nameless rule", { rules: [{ name: " ", criteria: inBerlin }] }, "lockRuleName"],
    [
      "two rules of one name",
      {
        rules: [
          { name: "One", criteria: inBerlin },
          { name: "ONE ", criteria: inBerlin },
        ],
      },
      "lockRuleNameTaken",
    ],
    [
      "six rules",
      { rules: Array.from({ length: 6 }, (_, i) => ({ name: `${i}`, criteria: inBerlin })) },
      "ruleLimit",
    ],
    [
      "a rule on an unknown field",
      { rules: [{ name: "One", criteria: { ...inBerlin, field: "Nope" } }] },
      "ruleField",
    ],
    ["no restricted action", { restrictedActions: [] }, "lockActionMissing"],
    ["an unusable field", { editableFields: ["Created_Time"] }, "lockFieldUnusable"],
    ["the owner as a field", { editableFields: ["Owner"] }, "lockFieldUnusable"],
    [
      "too many fields",
      { editableFields: Array.from({ length: 16 }, (_, i) => `${i}`) },
      "lockFieldLimit",
    ],
    ["an unknown profile", { exemptProfiles: ["gone"] }, "lockProfileUnknown"],
  ])("refuses %s", async (_, input, messageKey) => {
    const { admin } = organization();
    await expect(admin.locking.configure("Leads", config(input))).rejects.toMatchObject({
      messageKey,
    });
    expect(await configured(admin)).toBeNull();
  });

  it("refuses a rule about the lock itself, which would lock and free a record in turn", async () => {
    const { admin } = organization();
    await expect(
      admin.locking.configure(
        "Leads",
        config({
          automatic: true,
          rules: [
            { name: "Free", criteria: { field: "Locked__s", comparator: "equal", value: false } },
          ],
        }),
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("offers converting for leads only and no locking for modules without a lock", async () => {
    const { admin } = organization();
    await expect(
      admin.locking.configure("Deals", config({ restrictedActions: ["convert"] })),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(admin.locking.configure("Calls", config())).rejects.toMatchObject({
      messageKey: "moduleNotLockable",
    });
  });

  it.each([
    ["Calls", "Subject", "all-calls"],
    ["Events", "Event_Title", "all-meetings"],
    ["Campaigns", "Campaign_Name", "all-campaigns"],
  ])("a write to %s answers with public fields only", async (module, name, viewId) => {
    const { admin } = organization();
    const { fields } = await admin.getModule(module);
    const known = new Set(["id", ...fields.map((field) => field.apiName)]);
    const [stored] = (await admin.list(module, { viewId, page: 1, perPage: 10 })).records;
    const updated = await admin.update(module, stored?.id ?? "", { [name]: "Renamed" });
    expect(updated.fields[name]).toBe("Renamed");
    expect(Object.keys(updated.fields).filter((field) => !known.has(field))).toEqual([]);
  });
});

describe("automatic locks", () => {
  it("lock on create and on update, follow their criteria and answer with the new state", async () => {
    const { admin, as } = organization();
    await admin.locking.configure("Leads", automatic());
    const created = await lead(admin, { City: "Berlin" });
    expect(created.fields.Locked__s).toBe(true);
    const other = await lead(admin, { City: "Rome" });
    expect(other.fields.Locked__s).toBe(false);
    const updated = await admin.update("Leads", other.id, { City: "Berlin" });
    expect(updated.fields.Locked__s).toBe(true);
    expect((await admin.locking.info("Leads", other.id)).lock).toMatchObject({
      source: "rule",
      rule: { name: "Berlin", criteria: inBerlin },
      canUnlock: false,
      restrictedActions: ["edit"],
    });
    // Automation is not bound by the lock; leaving the criteria ends it.
    await as("admin", { source: "automation" }).update("Leads", other.id, { City: "Rome" });
    expect(await locked(admin, other)).toBe(false);
    await admin.update("Leads", other.id, { Company: "Free" });
  });

  it("see the score that the same write gives", async () => {
    const { orgId, admin } = organization();
    await new ScoringService(context(orgId)).save({
      name: "Fit",
      description: "",
      module: "Leads",
      active: true,
      fieldRules: [
        {
          id: "a",
          criteria: {
            rows: [{ field: "City", comparator: "equal", value: "Berlin" }],
            pattern: "1",
          },
          points: 20,
        },
      ],
      signalRules: [],
    });
    await admin.locking.configure(
      "Leads",
      config({
        automatic: true,
        rules: [
          { name: "Hot", criteria: { field: "Score", comparator: "greater_than", value: 10 } },
        ],
      }),
    );
    const { id, fields } = await admin.create("Leads", {
      Last_Name: "A",
      Company: "B",
      City: "Berlin",
    });
    expect(fields).toMatchObject({ Score: 20, Locked__s: true });
    expect((await admin.locking.info("Leads", id)).lock?.rule?.name).toBe("Hot");
  });

  it("lock stored records only when asked to", async () => {
    const { admin } = organization();
    const stored = await lead(admin, { City: "Berlin" });
    const saved = await admin.locking.configure("Leads", automatic());
    expect(await locked(admin, stored)).toBe(false);
    await admin.locking.configure("Leads", { ...saved, applyToExisting: true });
    expect(await locked(admin, stored)).toBe(true);
    // A new condition frees what no longer meets it, without the checkbox too.
    await admin.locking.configure("Leads", {
      ...saved,
      rules: saved.rules.map((rule) => ({ ...rule, criteria: { ...inBerlin, value: "Rome" } })),
    });
    expect(await locked(admin, stored)).toBe(false);
  });

  it("end with their rule, with the switch and with the configuration, also in the bin", async () => {
    const { admin } = organization();
    const berlin = { name: "Berlin", criteria: inBerlin };
    const rome = { name: "Rome", criteria: { ...inBerlin, value: "Rome" } };
    let saved = await admin.locking.configure("Leads", automatic({ rules: [berlin, rome] }));
    const a = await lead(admin, { City: "Berlin" });
    const b = await lead(admin, { City: "Rome" });
    saved = await admin.locking.configure("Leads", { ...saved, rules: saved.rules.slice(1) });
    expect([await locked(admin, a), await locked(admin, b)]).toEqual([false, true]);
    await admin.locking.configure("Leads", { ...saved, automatic: false });
    expect(await locked(admin, b)).toBe(false);
    await admin.locking.configure("Leads", { ...saved, applyToExisting: true });
    expect(await locked(admin, b)).toBe(true);
    await admin.delete("Leads", [b.id]);
    await admin.locking.remove("Leads");
    const [entry] = (await admin.recycleBin.list()).entries;
    await admin.recycleBin.restore([entry?.id ?? ""]);
    expect(await locked(admin, b)).toBe(false);
  });

  it("cannot be lifted by hand and stay when another rule takes over", async () => {
    const { admin, as } = organization();
    await admin.locking.configure(
      "Leads",
      automatic({
        rules: [
          { name: "Berlin", criteria: inBerlin },
          { name: "Acme", criteria: { field: "Company", comparator: "equal", value: "Acme" } },
        ],
      }),
    );
    const row = await lead(admin, { City: "Berlin", Company: "Acme" });
    await expect(admin.locking.unlock("Leads", row.id)).rejects.toMatchObject({
      messageKey: "ruleLockStays",
    });
    await as("admin", { source: "automation" }).update("Leads", row.id, { City: "Rome" });
    expect((await admin.locking.info("Leads", row.id)).lock?.rule?.name).toBe("Acme");
  });
});

describe("what a lock stops", () => {
  const everything = automatic({
    restrictedActions: ["edit", "delete", "tags", "convert", "change_owner", "send_email"],
    editableFields: ["Phone"],
  });

  it("lets only the open fields through, on every kind of update", async () => {
    const { admin, member } = organization();
    await admin.locking.configure("Leads", everything);
    const row = await lead(admin, { City: "Berlin", Phone: "1" });
    const free = await lead(admin);
    for (const service of [admin, member]) {
      await refused(service.update("Leads", row.id, { Company: "Other" }));
      await refused(service.update("Leads", row.id, { Company: "Other", Phone: "2" }));
      await refused(service.massUpdate("Leads", [free.id, row.id], { Company: "Other" }));
      await refused(service.changeOwner("Leads", [free.id, row.id], "clerk"));
      await refused(service.update("Leads", row.id, { Owner: "clerk" }));
      await refused(service.delete("Leads", [free.id, row.id]));
    }
    expect((await admin.get("Leads", free.id)).fields.Company).toBe("Example");
    // A form sends every field; the unchanged ones are no change.
    await member.update("Leads", row.id, { City: "Berlin", Company: "Example", Phone: "2" });
    await member.massUpdate("Leads", [free.id, row.id], { Phone: "3" });
    expect((await admin.get("Leads", row.id)).fields.Phone).toBe("3");
    expect(await locked(admin, row)).toBe(true);
    await expect(admin.update("Leads", free.id, { Locked__s: true })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("stops tags, conversion, merging and mail, and an import like its member", async () => {
    const { admin, as } = organization();
    await admin.locking.configure("Leads", everything);
    const row = await lead(admin, { City: "Berlin" });
    const free = await lead(admin);
    const tag = await admin.tags.createTag("Leads", { name: "Important" });
    await refused(admin.tags.addTags("Leads", row.id, [tag.id]));
    await refused(admin.convertLead(row.id, { contact: { create: { Last_Name: "New" } } }));
    await refused(admin.merge("Leads", { values: {}, masterId: free.id, duplicateIds: [row.id] }));
    await refused(admin.merge("Leads", { values: {}, masterId: row.id, duplicateIds: [free.id] }));
    await refused(admin.locking.assertAllowed("Leads", row.id, "send_email"));
    await admin.locking.assertAllowed("Leads", free.id, "send_email");
    await refused(
      as("admin", { source: "import", layoutRules: false }).update("Leads", row.id, {
        Company: "Imported",
      }),
    );
  });

  it("stops a conversion that would change a locked contact or account", async () => {
    const { admin } = organization();
    const contact = await admin.create("Contacts", { Last_Name: "Old", Department: "Sales" });
    await admin.locking.configure(
      "Contacts",
      automatic({
        rules: [
          { name: "Sales", criteria: { field: "Department", comparator: "equal", value: "Sales" } },
        ],
        applyToExisting: true,
      }),
    );
    const row = await lead(admin);
    await refused(
      admin.convertLead(row.id, {
        account: { create: { Account_Name: "Acme" } },
        contact: { reuseId: contact.id },
      }),
    );
    // Nothing of the refused conversion stays; without a change to the contact it goes through.
    await admin.convertLead(row.id, { contact: { reuseId: contact.id } });
  });

  it("refuses a cascading delete that reaches a locked record", async () => {
    const { admin } = organization();
    const account = await admin.create("Accounts", { Account_Name: "Parent" });
    const deal = await admin.create("Deals", {
      Deal_Name: "Locked deal",
      Account_Name: { module: "Accounts", id: account.id },
      Stage: "Qualification",
      Closing_Date: "2027-01-31",
    });
    await admin.locking.configure("Deals", config({ restrictedActions: ["delete"] }));
    await admin.locking.lock("Deals", deal.id, "Signed");
    await expect(admin.delete("Accounts", [account.id])).rejects.toMatchObject({
      messageKey: "relatedLocked",
    });
    // Only deleting is restricted.
    await admin.update("Deals", deal.id, { Deal_Name: "Renamed" });
  });

  it("leaves other work on the record alone", async () => {
    const { admin } = organization();
    await admin.locking.configure("Leads", automatic());
    const row = await lead(admin, { City: "Berlin" });
    await admin.create("Notes", {
      Note_Content: "Note",
      Parent_Id: { module: "Leads", id: row.id },
    });
    const task = await admin.create("Tasks", {
      Subject: "Call back",
      Who_Id: { module: "Leads", id: row.id },
    });
    expect(task.id).toBeTruthy();
    const tag = await admin.tags.createTag("Leads", { name: "Important" });
    await admin.tags.addTags("Leads", row.id, [tag.id]);
    await admin.changeOwner("Leads", [row.id], "clerk");
    // A copy is a new record: it is locked by its own values only.
    const { id: _id, ...fields } = (await admin.get("Leads", row.id)).fields;
    const copied = await admin.create(
      "Leads",
      { Last_Name: "Copy", Company: String(fields.Company) },
      { cloneFrom: row.id },
    );
    expect(copied.fields.Locked__s).toBe(false);
    await admin.delete("Leads", [row.id]);
    const [entry] = (await admin.recycleBin.list()).entries;
    await admin.recycleBin.restore([entry?.id ?? ""]);
    expect(await locked(admin, row)).toBe(true);
  });

  it("does not bind an exempt profile, whose edits can end the lock", async () => {
    const { admin, member, clerk } = organization();
    await admin.locking.configure("Leads", { ...everything, exemptProfiles: ["profile-clerk"] });
    const row = await lead(admin, { City: "Berlin" });
    await refused(member.update("Leads", row.id, { Company: "Other" }));
    await refused(admin.update("Leads", row.id, { Company: "Other" }));
    await clerk.update("Leads", row.id, { Company: "Other" });
    expect((await clerk.locking.info("Leads", row.id)).lock?.restrictedActions).toEqual([]);
    expect(await locked(admin, row)).toBe(true);
    await clerk.update("Leads", row.id, { City: "Rome" });
    expect(await locked(admin, row)).toBe(false);
  });

  it("keeps the older locks as strict as they were", async () => {
    const { admin, as } = organization();
    const { records } = await admin.list("Leads", {
      viewId: "all-leads",
      page: 1,
      perPage: 10,
      filters: { field: "Locked__s", comparator: "equal", value: true },
    });
    const old = records[0] as RecordData;
    await admin.locking.configure("Leads", config({ exemptProfiles: ["profile-admin"] }));
    await refused(admin.update("Leads", old.id, { Company: "Other" }));
    await refused(as("admin", { source: "automation" }).update("Leads", old.id, { City: "X" }));
    const info = await admin.locking.info("Leads", old.id);
    expect(info.lock).toMatchObject({ source: "legacy", canUnlock: true });
    await admin.locking.unlock("Leads", old.id);
    await admin.update("Leads", old.id, { Company: "Other" });
  });
});

describe("locking by hand", () => {
  it("does not let an importer bypass the profile's lock permission", async () => {
    const { admin, as } = organization();
    await admin.locking.configure("Leads", config());
    const barred = as("member", {}, (permissions) => {
      permissions.tools.lock = [];
    });
    expect(await barred.canImportLock("Leads")).toBe(false);
    await expect(
      barred.create(
        "Leads",
        { Last_Name: "Example", Company: "Example" },
        {
          sourceLocked: true,
          importJobId: "import",
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("needs the switch, the profile permission, edit rights and a reason", async () => {
    const { admin, member, as } = organization();
    const row = await lead(admin);
    expect(await admin.locking.info("Leads", row.id)).toEqual({ canLock: false, lock: null });
    await expect(admin.locking.lock("Leads", row.id, "Why")).rejects.toBeInstanceOf(ConflictError);
    await admin.locking.configure("Leads", config());
    const barred = as("member", {}, (permissions) => {
      permissions.tools.lock = [];
    });
    expect((await barred.locking.info("Leads", row.id)).canLock).toBe(false);
    await expect(barred.locking.lock("Leads", row.id, "Why")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const reader = as("member", {}, (permissions) => {
      permissions.modules.Leads.edit = false;
    });
    await expect(reader.locking.lock("Leads", row.id, "Why")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect((await member.locking.info("Leads", row.id)).canLock).toBe(true);
    for (const reason of ["  ", "x".repeat(256)])
      await expect(member.locking.lock("Leads", row.id, reason)).rejects.toMatchObject({
        messageKey: "lockReason",
      });
    await member.locking.lock("Leads", row.id, " Signed ");
    expect((await admin.locking.info("Leads", row.id)).lock).toMatchObject({
      source: "manual",
      by: "member",
      reason: "Signed",
      canUnlock: true,
    });
    await expect(member.locking.lock("Leads", row.id, "Again")).rejects.toMatchObject({
      messageKey: "alreadyLocked",
    });
  });

  it("is undone by the person who locked or an administrator, and then by the rules", async () => {
    const { admin, member, clerk } = organization();
    const saved = await admin.locking.configure("Leads", config());
    const row = await lead(admin, { City: "Berlin" });
    await member.locking.lock("Leads", row.id, "Mine");
    expect((await clerk.locking.info("Leads", row.id)).lock?.canUnlock).toBe(false);
    await expect(clerk.locking.unlock("Leads", row.id)).rejects.toMatchObject({
      messageKey: "unlockForbidden",
    });
    await member.locking.unlock("Leads", row.id);
    expect(await locked(admin, row)).toBe(false);
    await member.locking.lock("Leads", row.id, "Mine");
    // A lock by hand outlives a rule that comes and goes.
    await admin.locking.configure("Leads", {
      ...saved,
      automatic: true,
      rules: [{ name: "Berlin", criteria: inBerlin }],
      applyToExisting: true,
    });
    expect((await admin.locking.info("Leads", row.id)).lock?.source).toBe("manual");
    await admin.locking.unlock("Leads", row.id);
    expect((await admin.locking.info("Leads", row.id)).lock?.source).toBe("rule");
  });

  it("writes the timeline and nothing about the internal field", async () => {
    const { admin } = organization();
    await admin.locking.configure("Leads", automatic());
    const row = await lead(admin);
    await admin.locking.lock("Leads", row.id, "Signed");
    await admin.locking.unlock("Leads", row.id);
    await admin.update("Leads", row.id, { City: "Berlin" });
    const { events } = await admin.history.list("Leads", row.id, { perPage: 20 });
    expect(events.map(({ kind, payload }) => [kind, payload]).reverse()).toEqual([
      ["record_created", null],
      ["record_locked", { source: "manual", reason: "Signed", rule: null }],
      ["record_unlocked", { source: "manual", reason: null, rule: null }],
      ["fields_updated", null],
      ["record_locked", { source: "rule", reason: null, rule: "Berlin" }],
    ]);
    expect(events.flatMap((event) => event.changes.map((change) => change.apiName))).toEqual([
      "City",
    ]);
  });
});
