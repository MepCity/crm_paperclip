import { expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../../access";
import { changedFields } from "../../automation/records";
import { CustomizationService } from "../../customization/service";
import { addTestFields, fieldBase, type NewField } from "../../customization/test-fields";
import { ForbiddenError, RecordLockedError, ValidationError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { Criteria, RecordInput } from "../contract";
import { layoutState } from "../layout-rules";
import { brokenRules } from "../validation-rules";
import type { RecordWriteEvent } from "../write-observer";
import { createFixtureRecordHistoryService, createFixtureRecordService } from "./index";
import { fixtureCustomizationPort } from "./metadata-projection";
import { loadedStore } from "./open-store";
import { ScoringService } from "./scoring-service";

let next = 0;
const FIELD = "Agreed";
const agreed = (value: boolean): Criteria => ({ field: FIELD, comparator: "equal", value });

/**
 * Leads with a checkbox that was added after the first record: `old` has no value at all, `empty`
 * holds the null that records were given before.
 */
async function setup() {
  const ctx: OrgContext = {
    ...{ orgId: `checkbox-org-${++next}`, orgSlug: "checkbox", orgName: "Checkbox" },
    ...{ userId: "user-1", role: "admin" },
  };
  const events: RecordWriteEvent[] = [];
  const records = createFixtureRecordService(ctx, {
    system: true,
    writeObserver: {
      assertEditable: async () => {},
      afterWrite: async (event) => void events.push(event),
    },
  });
  const lead = async (name: string, more: RecordInput = {}) =>
    (await records.create("Leads", { Last_Name: name, Company: "Acme", ...more })).id;
  const old = await lead("Old");
  await addTestFields(ctx, "Leads", [
    { ...fieldBase, apiName: FIELD, label: FIELD, dataType: "boolean" },
    { ...fieldBase, apiName: "Preset", label: "Preset", dataType: "boolean", defaultValue: true },
  ]);
  const empty = await lead("Empty");
  const ticked = await lead("Ticked", { [FIELD]: true });
  const stored = (id: string) => loadedStore(ctx.orgId)?.modules.get("Leads")?.records.get(id);
  Object.assign(stored(empty)?.fields ?? {}, { [FIELD]: null, Email_Opt_Out: null });
  Reflect.deleteProperty(stored(old)?.fields ?? {}, FIELD);
  const names = async (filters: Criteria) =>
    (await records.list("Leads", { viewId: "all-leads", page: 1, perPage: 100, filters })).records
      .filter(({ id }) => stored(id)?.fields.Company === "Acme")
      .map(({ fields }) => fields.Last_Name)
      .sort();
  events.length = 0;
  return { ctx, events, records, lead, old, empty, ticked, stored, names };
}

it("stores a checkbox of every new record: its default, or unticked", async () => {
  const { records, lead, stored } = await setup();
  const id = await lead("New");
  expect(stored(id)?.fields).toMatchObject({ [FIELD]: false, Preset: true, Email_Opt_Out: false });
  // Null clears: that is unticked, also where the default is ticked.
  const cleared = await lead("Cleared", { [FIELD]: null, Preset: null });
  expect(stored(cleared)?.fields).toMatchObject({ [FIELD]: false, Preset: false });
  const updated = await records.update("Leads", id, { Preset: null });
  expect(updated.fields.Preset).toBe(false);
  expect(stored(id)?.fields.Preset).toBe(false);
  await records.massUpdate("Leads", [id], { [FIELD]: true });
  await records.massUpdate("Leads", [id], { [FIELD]: null });
  expect(stored(id)?.fields[FIELD]).toBe(false);
  expect(
    (await records.preview("Leads", { Last_Name: "P", Company: "Acme" })).fields,
  ).toMatchObject({ [FIELD]: false, Preset: true });
});

it("reads and finds a checkbox without a stored value as unticked, without writing", async () => {
  const { records, old, empty, stored, names } = await setup();
  // Copies: a record that was changed in place would equal itself.
  const before = structuredClone([stored(old), stored(empty)]);
  for (const id of [old, empty]) expect((await records.get("Leads", id)).fields[FIELD]).toBe(false);
  expect(await names(agreed(false))).toEqual(["Empty", "Old"]);
  expect(await names(agreed(true))).toEqual(["Ticked"]);
  const filters: Criteria = {
    groupOperator: "and",
    group: [{ field: "Company", comparator: "equal", value: "Acme" }, agreed(false)],
  };
  expect(await records.count("Leads", { viewId: "all-leads", filters })).toBe(2);
  const rows = await records.readAll("Leads", { fields: [FIELD], filters });
  expect(rows.map(({ fields }) => fields)).toEqual([{ [FIELD]: false }, { [FIELD]: false }]);
  expect([stored(old), stored(empty)]).toEqual(before);
  expect(stored(old)?.fields).not.toHaveProperty(FIELD);
});

it("sorts nothing stored together with unticked", async () => {
  const { records, lead } = await setup();
  await lead("False");
  const filters: Criteria = { field: "Company", comparator: "equal", value: "Acme" };
  const order = async (order: "asc" | "desc") =>
    (
      await records.list("Leads", {
        ...{ viewId: "all-leads", page: 1, perPage: 100, filters, sort: { field: FIELD, order } },
      })
    ).records.map(({ fields }) => fields[FIELD]);
  expect(await order("asc")).toEqual([false, false, false, true]);
  expect(await order("desc")).toEqual([true, false, false, false]);
});

it("is no change for the history or the rules when such a record is saved", async () => {
  const { ctx, records, events, old, empty, stored } = await setup();
  const history = createFixtureRecordHistoryService(ctx);
  const entriesOf = async (id: string) => (await history.list("Leads", id, { perPage: 25 })).events;
  const { fields } = await records.getModule("Leads");
  for (const id of [old, empty]) {
    events.length = 0;
    const entries = (await entriesOf(id)).length;
    await records.update("Leads", id, { Company: "Acme Ltd" });
    expect(stored(id)?.fields[FIELD]).toBe(false);
    const [event] = events;
    expect(events).toHaveLength(1);
    expect(event?.previous?.fields[FIELD]).toBe(false);
    const changed = changedFields(
      fields,
      event?.previous?.fields ?? {},
      event?.record.fields ?? {},
    );
    expect([...changed]).toEqual(["Company"]);
    const after = await entriesOf(id);
    expect(after).toHaveLength(entries + 1);
    expect(JSON.stringify(after[0])).not.toContain(FIELD);
    // Sending the unticked box of a form is no change either.
    events.length = 0;
    await records.update("Leads", id, { [FIELD]: false });
    for (const one of events)
      expect(changedFields(fields, one.previous?.fields ?? {}, one.record.fields).has(FIELD)).toBe(
        false,
      );
    expect(JSON.stringify(await entriesOf(id))).not.toContain(FIELD);
  }
  await records.update("Leads", old, { [FIELD]: true });
  expect(JSON.stringify(await entriesOf(old))).toContain(FIELD);
});

it("lets rules over stored records meet unticked", async () => {
  const { ctx, records, old } = await setup();
  await new ScoringService(ctx).save({
    ...{ name: "Fit", description: "", module: "Leads", active: true, signalRules: [] },
    fieldRules: [
      {
        id: "a",
        criteria: { rows: [{ field: FIELD, comparator: "equal", value: false }], pattern: "1" },
        points: 20,
      },
    ],
  });
  expect((await records.update("Leads", old, { City: "Izmir" })).fields.Score).toBe(20);
});

it("does not tell a reader without the field that it is unticked", async () => {
  const { ctx, old } = await setup();
  const reader = createFixtureRecordService(ctx, {
    access: async () =>
      buildAccessSnapshot({
        ...{ orgId: ctx.orgId, userId: ctx.userId, version: 1 },
        profile: { id: "p", kind: "standard", permissions: standardPermissions() },
        fieldRows: [{ module: "Leads", field: FIELD, access: "hidden" }],
        roles: [{ id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false }],
        members: [{ userId: ctx.userId, roleId: "r", profileId: "p" }],
        ...{ groupMembers: [], rules: [] },
        defaults: [{ module: "Leads", level: "public_read_write" }],
      }),
  });
  expect((await reader.get("Leads", old)).fields).not.toHaveProperty(FIELD);
  const listed = await reader.list("Leads", { viewId: "all-leads", page: 1, perPage: 100 });
  for (const { fields } of listed.records) expect(fields).not.toHaveProperty(FIELD);
  const query = { viewId: "all-leads", page: 1, perPage: 100 as const, filters: agreed(false) };
  await expect(reader.list("Leads", query)).rejects.toThrow(ForbiddenError);
});

it("counts an untouched box of a form as unticked only where the form says so", async () => {
  const { records } = await setup();
  const { fields } = await records.getModule("Leads");
  const known = new Map(fields.map((field) => [field.apiName, field]));
  const runtime = { userId: "user-1", timeZone: "Europe/Istanbul", now: new Date() };
  const condition = {
    criteria: agreed(false),
    showFields: [],
    showSections: [],
    requireFields: ["City"],
  };
  const rules = [{ field: FIELD, conditions: [condition] }] as never;
  const form = { id: "", fields: {} };
  expect([...layoutState(rules, form, { ...runtime, stored: true }, known).required]).toEqual([
    "City",
  ]);
  expect(layoutState(rules, form, runtime, known).required.size).toBe(0);
  expect(brokenRules([], form, undefined, { ...runtime, stored: true }, known)).toEqual([]);
});

const rowsField: NewField = {
  ...{ ...fieldBase, massUpdate: false, apiName: "Lines", label: "Lines" },
  ...{ dataType: "subform", acceptsJsonArray: true },
  subform: {
    ...{ type: "standard", maxRows: 5, reorder: true },
    columns: [
      { apiName: "Text", label: "Text", dataType: "text" },
      { apiName: "Done", label: "Done", dataType: "boolean" },
    ],
  },
};
const box = (more: Partial<NewField> = {}): NewField => ({
  ...{ ...fieldBase, apiName: FIELD, label: FIELD, dataType: "boolean" },
  ...more,
});

it("converts an unticked box as unticked, also where the target starts ticked", async () => {
  const { ctx, records, old, empty, ticked } = await setup();
  await addTestFields(ctx, "Contacts", [box({ apiName: "Told", defaultValue: true })]);
  const mapping = { Contacts: { Told: FIELD } };
  await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
    "Leads",
    {
      expectedRevision: (await records.getModuleProjection("Leads")).revision,
      command: { type: "conversion.patch", mapping },
    },
    ["conversion.patch"],
  );
  const told = async (id: string) => {
    const { contactId } = await records.convertLead(id, {
      contact: { create: { Last_Name: "Converted" } },
    });
    return (await records.get("Contacts", contactId as string)).fields.Told;
  };
  expect(await told(old)).toBe(false);
  expect(await told(empty)).toBe(false);
  expect(await told(ticked)).toBe(true);
});

it("takes the chosen value of a merged record that never had the field", async () => {
  const { ctx, records, lead, stored, ticked, old } = await setup();
  await records.merge("Leads", {
    ...{ masterId: ticked, duplicateIds: [old], values: {} },
    sources: { [FIELD]: old },
  });
  expect(stored(ticked)?.fields[FIELD]).toBe(false);
  // The same for a field of any other type, where the chosen value is empty.
  await addTestFields(ctx, "Leads", [
    { ...fieldBase, apiName: "Memo", label: "Memo", dataType: "text", maxLength: 50 },
  ]);
  const master = await lead("Master", { Memo: "Kept" });
  const other = await lead("Other");
  Reflect.deleteProperty(stored(other)?.fields ?? {}, "Memo");
  await records.merge("Leads", {
    ...{ masterId: master, duplicateIds: [other], values: {} },
    sources: { Memo: other },
  });
  expect(stored(master)?.fields.Memo).toBeNull();
});

it("lets a locked record be saved with its untouched boxes", async () => {
  const { ctx, old, empty, stored } = await setup();
  await addTestFields(ctx, "Leads", [rowsField]);
  const records = createFixtureRecordService(ctx);
  await records.update("Leads", old, { Lines: [{ Text: "One" }] });
  const [line = {}] = (stored(old)?.fields.Lines ?? []) as Record<string, unknown>[];
  Reflect.deleteProperty(line, "Done");
  await records.locking.configure("Leads", {
    ...{ manual: true, automatic: false, rules: [], exemptProfiles: [] },
    ...{ restrictedActions: ["edit"], editableFields: ["City"] },
  });
  for (const id of [old, empty]) {
    await records.locking.lock("Leads", id, "Signed");
    Object.assign(stored(id)?.fields ?? {}, { [FIELD]: null });
    const { Lines } = (await records.get("Leads", id)).fields;
    const input = { City: "Izmir", [FIELD]: false, ...(Lines ? { Lines } : {}) };
    expect((await records.update("Leads", id, input)).fields.City).toBe("Izmir");
    await records.update("Leads", id, { City: "Bursa", [FIELD]: null });
    await expect(records.update("Leads", id, { [FIELD]: true })).rejects.toThrow(RecordLockedError);
  }
});

it("puts records that are linked to nothing last, in both directions", async () => {
  const { ctx, records } = await setup();
  await addTestFields(ctx, "Accounts", [box()]);
  const contact = async (name: string, ticked?: boolean | null) => {
    const account =
      ticked === undefined
        ? undefined
        : await records.create("Accounts", { Account_Name: name, [FIELD]: ticked });
    if (account && ticked === null)
      Object.assign(
        loadedStore(ctx.orgId)?.modules.get("Accounts")?.records.get(account.id)?.fields ?? {},
        { [FIELD]: null },
      );
    await records.create("Contacts", {
      ...{ Last_Name: name, Department: "Sorted" },
      ...(account ? { Account_Name: { module: "Accounts", id: account.id } } : {}),
    });
  };
  await contact("Alone");
  await contact("Ticked", true);
  await contact("Empty", null);
  await contact("Unticked", false);
  const order = async (order: "asc" | "desc") =>
    (
      await records.list("Contacts", {
        ...{ viewId: "all-contacts", page: 1, perPage: 100 },
        filters: { field: "Department", comparator: "equal", value: "Sorted" },
        sort: { field: `Account_Name.${FIELD}`, order },
      })
    ).records.map(({ fields }) => fields.Last_Name);
  expect(await order("asc")).toEqual(["Unticked", "Empty", "Ticked", "Alone"]);
  expect(await order("desc")).toEqual(["Ticked", "Unticked", "Empty", "Alone"]);
});

it("takes a required box that was not sent, or cleared, as unticked", async () => {
  const { ctx, records, lead, stored } = await setup();
  await addTestFields(ctx, "Leads", [box({ apiName: "Must", required: true })]);
  expect(stored(await lead("Left out"))?.fields.Must).toBe(false);
  const id = await lead("Cleared", { Must: null });
  expect(stored(id)?.fields.Must).toBe(false);
  await records.update("Leads", id, { Must: true });
  expect((await records.update("Leads", id, { Must: null })).fields.Must).toBe(false);
  await expect(records.create("Leads", { Company: "Acme" })).rejects.toThrow(ValidationError);
  const { subform } = rowsField;
  const columns = (subform?.columns ?? []).map((column) => ({
    ...column,
    required: true as const,
  }));
  await addTestFields(ctx, "Leads", [
    { ...rowsField, subform: { ...subform, columns } as NonNullable<NewField["subform"]> },
  ]);
  expect((await records.update("Leads", id, { Lines: [{ Text: "One" }] })).fields.Lines).toEqual([
    expect.objectContaining({ Text: "One", Done: false }),
  ]);
  await expect(records.update("Leads", id, { Lines: [{ Done: true }] })).rejects.toThrow(
    ValidationError,
  );
});

it("stores the boxes of new subform rows, and tells of no change when an old row gets them", async () => {
  const { ctx, records, lead, stored } = await setup();
  await addTestFields(ctx, "Leads", [rowsField]);
  const id = await lead("Rows", { Lines: [{ Text: "One" }, { Text: "Two", Done: true }, {}] });
  const lines = () => stored(id)?.fields.Lines as Record<string, unknown>[];
  expect(lines()).toMatchObject([
    { Text: "One", Done: false },
    { Text: "Two", Done: true },
  ]);
  Reflect.deleteProperty(lines()[0] ?? {}, "Done");
  const history = createFixtureRecordHistoryService(ctx);
  await records.update("Leads", id, { City: "Izmir" });
  expect(lines()[0]).toMatchObject({ Text: "One", Done: false });
  const [entry] = (await history.list("Leads", id, { perPage: 25 })).events;
  expect(JSON.stringify(entry)).toContain("City");
  expect(JSON.stringify(entry)).not.toContain("Lines");
});

it("lets who may not write a box leave it as a new record gets it", async () => {
  const { ctx } = await setup();
  const writer = createFixtureRecordService(ctx, {
    access: async () =>
      buildAccessSnapshot({
        ...{ orgId: ctx.orgId, userId: ctx.userId, version: 1 },
        profile: { id: "p", kind: "standard", permissions: standardPermissions() },
        fieldRows: [FIELD, "Preset"].map((field) => ({
          ...{ module: "Leads", field, access: "read_only" as const },
        })),
        roles: [{ id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false }],
        members: [{ userId: ctx.userId, roleId: "r", profileId: "p" }],
        ...{ groupMembers: [], rules: [] },
        defaults: [{ module: "Leads", level: "public_read_write" }],
      }),
  });
  const create = (more: RecordInput) =>
    writer.create("Leads", { Last_Name: "Reader", Company: "Acme", ...more });
  expect((await create({ [FIELD]: null })).fields).toMatchObject({ [FIELD]: false, Preset: true });
  await expect(create({ [FIELD]: true })).rejects.toThrow(ForbiddenError);
  await expect(create({ Preset: null })).rejects.toThrow(ForbiddenError);
});
