import { randomUUID } from "node:crypto";
import type { OrgContext } from "@crm/core";
import { cloneProfile, listProfiles, putFieldPermissions, updateProfile } from "@crm/core/access";
import { CustomizationService } from "@crm/core/customization";
import { addTestFields, everyField, fieldBase } from "@crm/core/customization/test-fields";
import { MCP_SCOPES } from "@crm/core/mcp";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { getApprovals } from "@/lib/approvals";
import { getAutomation, getAutomationRules } from "@/lib/automation";
import { getBlueprintSetup } from "@/lib/blueprints";
import { getRecordHistoryService, getRecordService, getTagService } from "@/lib/records";
import { toolsOf } from "./servers";
import { askServer, connectClient } from "./test-client";

const SERVER = "crm-data-operations";
const BOTH = [MCP_SCOPES.read, MCP_SCOPES.execute];

let ctx: OrgContext;
let admin: string;
/** May create and change leads and contacts; Email is hidden from them, Phone read-only. */
let narrow: { ctx: OrgContext; token: string };
let reader: string;

const ask = (token: string, method: string, params: object = {}) =>
  askServer({ orgSlug: ctx.orgSlug, server: SERVER, token }, method, params);

// biome-ignore lint/suspicious/noExplicitAny: every tool answers with another shape
type Answer = any;

/** What a tool answers, or `{ refused }` with the words of its refusal. */
async function call(name: string, input: object = {}, token = admin): Promise<Answer> {
  const { status, message } = await ask(token, "tools/call", { name, arguments: input });
  expect(status).toBe(200);
  if (message.error) throw new Error(message.error.message);
  const { text } = message.result.content[0];
  return message.result.isError ? { refused: text } : JSON.parse(text);
}
/** The rows of a call of which every row was refused. */
const CASE = { Case_Origin: "Phone" };
const rowsOf = ({ refused }: { refused: string }): Answer[] =>
  JSON.parse(refused.slice(refused.indexOf("{"))).results;
const key = () => ({ request_key: randomUUID() });
const create = (module: string, records: object[], token = admin) =>
  call("createRecords", { module, records, ...key() }, token);
const get = async (module: string, id: string) =>
  (await getRecordService(ctx).get(module, id)).fields;

beforeAll(async () => {
  ({ ctx } = await createTestOrganization());
  await addTestFields(ctx, "Leads", everyField);
  await addTestFields(ctx, "Leads", [
    {
      ...{ ...fieldBase, massUpdate: false },
      ...{ apiName: "Visits", label: "Visits", dataType: "subform", acceptsJsonArray: true },
      subform: {
        ...{ type: "standard", maxRows: 5, reorder: true },
        columns: [
          { apiName: "Place", label: "Place", dataType: "text", required: true },
          { apiName: "At", label: "At", dataType: "datetime" },
          { apiName: "Item", label: "Item", dataType: "lookup", lookup: { module: "Products" } },
        ],
      },
    },
  ]);
  const port = fixtureCustomizationPort();
  await new CustomizationService(ctx, port, true).execute(
    "Leads",
    {
      expectedRevision: port.revision(ctx.orgId, "Leads"),
      command: {
        type: "validationRule.save",
        rule: {
          field: "field:City",
          criteria: { field: "field:City", comparator: "equal", value: "Kapalı" },
          ...{ message: "Bu şehir kapalı", executesOn: "create_edit", active: true },
        },
      },
    } as never,
    ["validationRule.save"] as never,
  );
  const standard = (await listProfiles(ctx)).find((row) => row.kind === "standard");
  const profile = await cloneProfile(ctx, { sourceProfileId: standard?.id as string, name: "N" });
  const { permissions } = profile;
  await updateProfile(ctx, {
    profileId: profile.id,
    permissions: {
      ...permissions,
      modules: {
        ...permissions.modules,
        Leads: { view: true, create: true, edit: true, delete: false },
        Accounts: { view: true, create: false, edit: false, delete: false },
        Vendors: { view: false, create: false, edit: false, delete: false },
      },
      tools: { ...permissions.tools, massDelete: [], tags: false },
      features: { ...permissions.features, mcp: { getData: true, executeActions: true } },
    },
  });
  await putFieldPermissions(ctx, {
    ...{ profileId: profile.id, module: "Leads" },
    fields: [
      { field: "Email", access: "hidden" },
      { field: "Phone", access: "read_only" },
    ],
  });
  const added = await addAccessTestMember(ctx, { profile: profile.id });
  narrow = { ctx: added.ctx, token: await connectClient(added.ctx, SERVER, BOTH) };
  admin = await connectClient(ctx, SERVER, BOTH);
  reader = await connectClient(ctx, SERVER, [MCP_SCOPES.read]);
}, 180_000);

describe("the tools of the server", () => {
  it("say which of them change something, and how", async () => {
    const { message } = await ask(admin, "tools/list");
    const tools: Answer[] = message.result.tools;
    expect(tools.map(({ name }) => name)).toEqual(toolsOf(SERVER).map(({ name }) => name));
    for (const { name, inputSchema, annotations, description } of tools) {
      const changes = /^(create|update|upsert|delete|convert|postAdd|postRemove|restore)/.test(
        name,
      );
      expect(annotations.readOnlyHint, name).toBe(!changes);
      expect(typeof annotations.destructiveHint, name).toBe(changes ? "boolean" : "undefined");
      expect(inputSchema.additionalProperties, name).toBe(false);
      expect(description.length, name).toBeLessThan(4_000);
    }
    expect(tools.find(({ name }) => name === "deleteRecords").annotations).toMatchObject({
      ...{ destructiveHint: true, idempotentHint: true },
    });
    // A model reads all of it before every conversation.
    expect(JSON.stringify(tools).length).toBeLessThan(26_000);
  });

  it("are all asked for when a client signs in", async () => {
    const { status, headers } = await ask("none", "tools/list");
    expect(status).toBe(401);
    expect(headers.get("WWW-Authenticate")).toContain('scope="mcp:read mcp:execute"');
  });

  it("change nothing for a client that was only allowed to read", async () => {
    const listed = await ask(reader, "tools/list");
    const names = listed.message.result.tools.map(({ name }: { name: string }) => name);
    expect(names).toContain("getRecords");
    for (const { name, access } of toolsOf(SERVER))
      expect(names.includes(name)).toBe(access === "read");
    const input = { module: "Leads", records: [{ Last_Name: "Yok", Company: "X" }], ...key() };
    const refused = await ask(reader, "tools/call", { name: "createRecords", arguments: input });
    expect(refused.status).toBe(403);
    expect(refused.headers.get("WWW-Authenticate")).toContain('scope="mcp:execute"');
    expect((await call("searchRecords", { text: "Yok" })).results).toEqual([]);
  });
});

describe("creating and updating", () => {
  it("stores a value of every type, with Turkish letters", async () => {
    const product = (await create("Products", [{ Product_Name: "Kürek" }])).results[0].id;
    const account = (await create("Accounts", [{ Account_Name: "Işık A.Ş." }])).results[0].id;
    const row = {
      ...{ Last_Name: "Çağrı İğdır", Company: "Öz Şafak Ltd.", Owner: ctx.userId },
      ...{ Mail: "a@example.test", Line: "+90 212 555 01 01", Link: "https://ornek.example" },
      ...{ Count: 4, Ratio: 1.25, Cost: 1250.5, Serial: "12345678901", Checked: false },
      ...{ Day: "2026-12-24", Moment: "2026-12-24T14:30:00+03:00", Choice: "a" },
      ...{ Choices: ["x", "z"], Product: product, Partners: [account], Engineer: ctx.userId },
      Visits: [{ Place: "Kadıköy", At: "2026-12-24T09:00:00+03:00", Item: product }],
    };
    const { done, results } = await create("Leads", [row]);
    expect([done, results[0].status]).toEqual([1, "created"]);
    const stored = await get("Leads", results[0].id);
    expect(stored).toMatchObject({
      ...{ Last_Name: "Çağrı İğdır", Company: "Öz Şafak Ltd.", Cost: 1250.5, Total: 5002 },
      ...{ Day: "2026-12-24", Choice: "a", Choices: ["x", "z"], Engineer: ctx.userId },
      Product: { module: "Products", id: product },
      Partners: [{ module: "Accounts", id: account }],
      Visits: [{ Place: "Kadıköy", Item: { module: "Products", id: product } }],
      Created_By: ctx.userId,
    });
    expect(Date.parse(String(stored.Moment))).toBe(Date.parse("2026-12-24T11:30:00Z"));
    // What getRecord answers can be sent back as it is.
    const read = await call("getRecord", { module: "Leads", id: results[0].id });
    const { id, Product, Partners, Visits, Owner, Choices } = read;
    const again = { module: "Leads", records: [{ id, Product, Partners, Visits, Owner, Choices }] };
    expect((await call("updateRecords", again)).results).toEqual([
      { row: 1, id, status: "updated" },
    ]);
    expect((await get("Leads", id)).Visits).toEqual(stored.Visits);
  });

  it("describes the columns of a subform", async () => {
    const { fields } = await call("getFields", { module: "Leads", fields: ["Visits"] });
    expect(fields[0]).toMatchObject({
      max_rows: 5,
      columns: [
        { field: "Place", type: "text", required: true },
        { field: "At", type: "datetime" },
        { field: "Item", type: "lookup", leads_to: ["Products"] },
      ],
    });
  });

  it("says what a refused value should have been", async () => {
    const answer = await create("Leads", [
      {
        ...{ Last_Name: "Yanlış", Company: "X", Cost: "1.250,50 TL", Day: "24.12.2026" },
        ...{ Moment: "2026-12-24 14:30", Choice: "a label", Nope: 1, Checked: "evet" },
      },
    ]);
    expect(rowsOf(answer)[0].fields.Nope[0]).toContain("getFields");
    const others = await create("Leads", [
      {
        ...{ Last_Name: "Yanlış", Company: "X", Cost: "1.250,50 TL", Day: "24.12.2026" },
        ...{ Moment: "2026-12-24 14:30", Choice: "a label", Checked: "evet" },
      },
    ]);
    const { results, expected_values } = JSON.parse(
      others.refused.slice(others.refused.indexOf("{")),
    );
    expect(Object.keys(results[0].fields).sort()).toEqual([
      ...["Checked", "Choice", "Cost", "Day", "Moment"],
    ]);
    expect(expected_values).toMatchObject({
      ...{ Cost: "a number such as 1250.5", Choice: "one of: a | b", Checked: "true or false" },
      Moment: expect.stringContaining("+03:00"),
    });
  });

  it("says which fields take no value at all", async () => {
    const names = ["Created_Time", "Created_By", "Full_Name", "Tag", "Owner", "City"];
    const { fields } = await call("getFields", { module: "Leads", fields: names });
    const closed = fields.flatMap(({ field, read_only }: Answer) => (read_only ? [field] : []));
    expect(closed.sort()).toEqual(["Created_By", "Created_Time", "Full_Name", "Tag"]);
    const answer = await create("Leads", [
      { Last_Name: "Sistem", Company: "X", Full_Name: "Başka", Day: "24.12.2026" },
    ]);
    expect(Object.keys(rowsOf(answer)[0].fields).sort()).toEqual(["Day", "Full_Name"]);
    expect(answer.refused).toContain('"expected_values":{"Day":"a day as YYYY-MM-DD"}');
  });

  it("tells of the good rows however long the wrong ones are", async () => {
    const [{ id }] = (await create("Leads", [{ Last_Name: "Kısa", Company: "X" }])).results;
    const wrong = Object.fromEntries(
      Array.from({ length: 700 }, (_, index) => [`Field_${index}_${"x".repeat(60)}`, 1]),
    );
    const { done, refused, results } = await call("updateRecords", {
      module: "Leads",
      records: [
        { id, City: "Rize" },
        { id: "9".repeat(100_000), City: "Rize" },
        { id, ...wrong },
      ],
    });
    expect([done, refused]).toEqual([1, 2]);
    expect(results.map(({ status }: Answer) => status)).toEqual(["updated", "refused", "refused"]);
    expect(results[1].id).toHaveLength(60);
    expect((await get("Leads", id)).City).toBe("Rize");
  });

  it("does not write back a text that an answer cut off", async () => {
    const whole = "ş".repeat(700);
    const { id } = (await create("Leads", [{ Last_Name: "Uzun", Company: "X", Memo: whole }]))
      .results[0];
    const { records } = await call("getRecords", {
      ...{ module: "Leads", fields: ["Memo"] },
      filters: [{ field: "Last_Name", operator: "equal", value: "Uzun" }],
    });
    const refused = await call("updateRecords", {
      module: "Leads",
      records: [{ id, Memo: records[0].Memo }],
    });
    expect(rowsOf(refused)[0].fields.Memo[0]).toContain("cut off");
    expect((await get("Leads", id)).Memo).toBe(whole);
  });

  it("answers a batch row by row in its order and keeps the good rows", async () => {
    const records = Array.from({ length: 100 }, (_, index) => ({
      Last_Name: index % 10 === 3 ? "" : `Toplu ${index}`,
      ...{ Company: "Toplu A.Ş.", City: index % 10 === 7 ? "Kapalı" : "İzmir" },
    }));
    const { done, refused, results } = await create("Leads", records);
    expect([done, refused, results.length]).toEqual([80, 20, 100]);
    results.forEach((result: Answer, index: number) => {
      expect(result.row).toBe(index + 1);
      const wrong = { 3: "Last_Name", 7: "City" }[index % 10];
      expect(result.status).toBe(wrong ? "refused" : "created");
      if (wrong) expect(Object.keys(result.fields)).toEqual([wrong]);
    });
    expect(results[7].fields.City).toEqual(["Bu şehir kapalı"]);
    expect((await get("Leads", results[99].id)).Last_Name).toBe("Toplu 99");
    const more = await call("createRecords", {
      ...{ module: "Leads", records: [...records, records[0]], ...key() },
    });
    expect(more.refused).toMatch(/100/);
  }, 120_000);

  it("refuses an attachment without its content, and keeps links", async () => {
    const [lead] = (await create("Leads", [{ Last_Name: "Ek", Company: "X" }])).results;
    const Parent_Id = { module: "Leads", id: lead.id };
    const file = { File_Name: "teklif.pdf", Size: "10", Parent_Id };
    const refused = await create("Attachments", [file]);
    expect(refused.refused).toContain("$link_url");
    const url = "https://example.test/teklif.pdf";
    const link = { File_Name: url, Size: "0", Parent_Id, $type: "link", $link_url: url };
    expect((await create("Attachments", [link])).results[0].id).toBeTruthy();
  });

  it("stores nothing twice when a call is repeated with its key", async () => {
    const count = async () =>
      (
        await call("getRecordCount", {
          module: "Tasks",
          filters: [{ field: "Subject", operator: "equal", value: "Ara" }],
        })
      ).count;
    const same = { module: "Tasks", records: [{ Subject: "Ara" }, { Subject: "Ara" }], ...key() };
    const [first, second] = await Promise.all([
      call("createRecords", same),
      call("createRecords", same),
    ]);
    const ids = ({ results }: Answer) => results.map(({ id }: { id: string }) => id);
    expect(ids(second)).toEqual(ids(first));
    expect(await count()).toBe(2);
    const late = await call("createRecords", same);
    expect(late.results.map(({ status }: Answer) => status)).toEqual(
      Array(2).fill("stored_before"),
    );
    // The key belongs to the content: used for something else, it hides nothing.
    const other = await call("createRecords", { ...same, records: [{ Subject: "Yaz" }] });
    expect(other.results[0].status).toBe("created");
    expect(await count()).toBe(2);
  });

  it("take 100 records with long texts, and say what to do when it is too much", async () => {
    const records = (length: number) =>
      Array.from({ length: 100 }, (_, row) => ({
        ...{ Last_Name: `Uzun ${row}`, Company: "B", Description: "x".repeat(length) },
      }));
    expect((await create("Leads", records(9_000))).done).toBe(100);
    const { status, message } = await ask(admin, "tools/call", {
      name: "createRecords",
      arguments: { module: "Leads", records: records(11_000), ...key() },
    });
    expect(status).toBe(413);
    expect(message.error.message).toContain("nothing was done. Send fewer records in one call");
  });

  it("does not make a record again that was deleted since", async () => {
    const same = { module: "Tasks", records: [{ Subject: "Silinen" }], ...key() };
    const { id } = (await call("createRecords", same)).results[0];
    await call("deleteRecords", { module: "Tasks", ids: [id] });
    const [row] = rowsOf(await call("createRecords", same));
    expect(row).toMatchObject({ row: 1, status: "refused" });
    expect(row.message).toMatch(new RegExp(`${id}.*deleted since.*restoreRecycleBinRecords`));
    const { entries } = await call("getRecycleBinRecords", { module: "Tasks" });
    const { id: entry } = entries.find((row: Answer) => row.record_id === id);
    await call("restoreRecycleBinRecords", { ids: [entry] });
    expect((await call("createRecords", same)).results[0]).toMatchObject({
      ...{ id, status: "stored_before" },
    });
    // Somebody else's key is another one, even when it is spelled the same.
    const own = { ...same, module: "Leads", records: [{ Last_Name: "İki", Company: "B" }] };
    const [mine, theirs] = [
      await call("createRecords", own),
      await call("createRecords", own, narrow.token),
    ];
    expect(theirs.results[0].status).toBe("created");
    expect(theirs.results[0].id).not.toBe(mine.results[0].id);
  });

  it("updates by the duplicate-check field and creates what is new", async () => {
    const Email = "tek@example.test";
    const { id } = (await create("Contacts", [{ Last_Name: "Eski", Email }])).results[0];
    const { results } = await call("upsertRecords", {
      ...{ module: "Contacts", duplicate_check_fields: ["Email"], ...key() },
      records: [
        { Last_Name: "Yeni", Email },
        { Last_Name: "Başka", Email: "yok@example.test" },
        { First_Name: "Adsız" },
      ],
    });
    expect(results).toEqual([
      { row: 1, id, status: "updated", found_by: "Email" },
      { row: 2, id: expect.any(String), status: "created" },
      expect.objectContaining({ row: 3, status: "refused", code: "MANDATORY_NOT_FOUND" }),
    ]);
    expect((await get("Contacts", id)).Last_Name).toBe("Yeni");
    const double = await create("Contacts", [{ Last_Name: "Çift", Email }]);
    expect(rowsOf(double)[0]).toMatchObject({ code: "DUPLICATE_DATA" });
  });

  it("starts the workflow rules and writes the person into the history", async () => {
    const rule = await getAutomationRules().saveWorkflow(ctx, {
      ...{ module: "Vendors", name: "Mark", description: "", active: true },
      trigger: { kind: "record", on: "create", repeat: true },
      branches: [
        {
          criteria: null,
          actions: [{ kind: "field_update", field: "Description", value: "kural" }],
          scheduled: [],
        },
      ],
    });
    const { id } = (await create("Vendors", [{ Vendor_Name: "Tedarik" }])).results[0];
    await getAutomation().idle();
    expect((await get("Vendors", id)).Description).toBe("kural");
    expect(await getAutomationRules().runs(ctx, rule.id)).toHaveLength(1);
    const { events } = await getRecordHistoryService(ctx).list("Vendors", id, { perPage: 10 });
    expect(events.at(-1)?.actor.id).toBe(ctx.userId);
  });
});

describe("the rights of the person", () => {
  const lead = async (values = {}) =>
    (
      await create("Leads", [
        { Last_Name: "Hak", Company: "X", Owner: narrow.ctx.userId, ...values },
      ])
    ).results[0].id;

  it("hold for modules", async () => {
    const listed = await call("getModules", {}, narrow.token);
    const names = listed.modules.map(({ module }: Answer) => module);
    expect(names).toEqual(expect.arrayContaining(["Leads", "Accounts", "Tasks"]));
    expect(names).not.toContain("Vendors");
    const accounts = await create("Accounts", [{ Account_Name: "Olmaz" }], narrow.token);
    expect(accounts.refused).toContain("does not allow this in Accounts");
    const id = await lead();
    for (const [tool, input] of [
      ["deleteRecords", { module: "Leads", ids: [id] }],
      ["postAddTags", { module: "Leads", ids: [id], tags: ["x"] }],
      ["upsertRecords", { module: "Accounts", records: [{ Account_Name: "Olmaz" }], ...key() }],
      ["getRecords", { module: "Vendors" }],
      ["getRecordCount", { module: "Vendors" }],
      ["executeCOQLQuery", { query: "SELECT Vendor_Name FROM Vendors" }],
      ["getRecord", { module: "Vendors", id }],
      ["createRecords", { module: "Vendors", records: [{ Vendor_Name: "Olmaz" }], ...key() }],
    ] as const)
      expect(await call(tool, input, narrow.token), tool).toHaveProperty("refused");
    expect((await get("Leads", id)).Last_Name).toBe("Hak");
  });

  it("hold for hidden and read-only fields", async () => {
    const id = await lead({ Email: "gizli@example.test", Phone: "+90 212 555 01 01" });
    const change = (values: object) =>
      call("updateRecords", { module: "Leads", records: [{ id, ...values }] }, narrow.token);
    expect(rowsOf(await change({ Email: "x@example.test" }))[0].fields.Email[0]).toContain(
      "no such field",
    );
    expect(rowsOf(await change({ Phone: "+90 212 555 01 02" }))[0].fields.Phone).toBeDefined();
    expect((await change({ City: "Bursa" })).done).toBe(1);
    expect(await get("Leads", id)).toMatchObject({
      ...{ Email: "gizli@example.test", Phone: "+90 212 555 01 01", City: "Bursa" },
    });
    // A hidden address must not be found by adding a record with the same one.
    const probe = await call(
      "upsertRecords",
      {
        ...{ module: "Leads", duplicate_check_fields: ["Email"], ...key() },
        records: [{ Last_Name: "Y", Company: "X" }],
      },
      narrow.token,
    );
    expect(probe).toHaveProperty("refused");
  });

  it("do not tell the name of a hidden field that a new record needs", async () => {
    const { ctx: org } = await createTestOrganization();
    const base = { ...fieldBase, massUpdate: false, required: true };
    await addTestFields(org, "Accounts", [
      { ...base, apiName: "Secret_Grade", label: "Secret", dataType: "text", maxLength: 20 },
    ]);
    const standard = (await listProfiles(org)).find((row) => row.kind === "standard");
    const profile = await cloneProfile(org, { sourceProfileId: standard?.id as string, name: "H" });
    const { features } = profile.permissions;
    const mcp = { getData: true, executeActions: true };
    await updateProfile(org, {
      profileId: profile.id,
      permissions: { ...profile.permissions, features: { ...features, mcp } },
    });
    await putFieldPermissions(org, {
      ...{ profileId: profile.id, module: "Accounts" },
      fields: [{ field: "Secret_Grade", access: "hidden" }],
    });
    const person = (await addAccessTestMember(org, { profile: profile.id })).ctx;
    const token = await connectClient(person, SERVER, BOTH);
    const lead = await getRecordService(person).create("Leads", { Last_Name: "A", Company: "B" });
    for (const [name, input] of [
      ["createRecords", { module: "Accounts", records: [{ Account_Name: "B" }], ...key() }],
      ["convertLead", { id: lead.id }],
    ] as const) {
      const answer = await askServer(
        { orgSlug: org.orgSlug, server: SERVER, token },
        ...(["tools/call", { name, arguments: input }] as const),
      );
      const { isError, content } = answer.message.result;
      expect(isError, name).toBe(true);
      expect(content[0].text).toContain("A required field that you may not see is empty");
      expect(content[0].text).not.toContain("Secret");
    }
  });

  it("hold for a locked record, for everybody", async () => {
    const [locked, free] = [await lead(), await lead()];
    const { locking } = getRecordService(ctx);
    await locking.configure("Leads", {
      ...{ manual: true, automatic: false, rules: [], exemptProfiles: [] },
      ...{ restrictedActions: ["edit", "delete"], editableFields: [] },
    } as never);
    await locking.lock("Leads", locked, "İmzalandı");
    const input = {
      module: "Leads",
      records: [locked, free].map((id) => ({ id, City: "Muğla" })),
    };
    for (const token of [narrow.token, admin])
      expect((await call("updateRecords", input, token)).results).toEqual([
        expect.objectContaining({ row: 1, id: locked, status: "refused", code: "RECORD_LOCKED" }),
        { row: 2, id: free, status: "updated" },
      ]);
    const { refused } = await call("deleteRecords", { module: "Leads", ids: [free, locked] });
    expect(refused).toContain("Nothing was changed");
    expect(rowsOf({ refused })[0].message).toContain("another one was refused");
    expect((await get("Leads", free)).City).toBe("Muğla");
  });

  it("hold while a record waits for an approval", async () => {
    const { processes } = getApprovals();
    const { id: process } = await processes.create(ctx, "approval", {
      ...{ name: "Every campaign", module: "Campaigns", trigger: "create" },
      steps: [{ name: "One", rule: "any", approvers: { kind: "users", refs: [ctx.userId] } }],
    });
    await processes.update(ctx, "approval", process, { active: true });
    const Campaign_Name = "Onay bekler";
    const input = [{ Campaign_Name, Type: "Webinar" }];
    const [{ id }] = (await create("Campaigns", input, narrow.token)).results;
    const module = "Campaigns";
    for (const answer of [
      await call("updateRecords", { module, records: [{ id, Type: "Others" }] }, narrow.token),
      await call("deleteRecords", { module, ids: [id] }, narrow.token),
    ])
      expect(rowsOf(answer)[0].message).toContain("while an approval is pending");
    expect((await get("Campaigns", id)).Type).toBe("Webinar");
  });

  it("leave the field of a blueprint to its transitions", async () => {
    const setup = getBlueprintSetup();
    const head = { name: "Cases process", description: "" };
    const { id: blueprint, revision } = await setup.create(ctx, {
      ...{ ...head, module: "Cases", field: "Status", criteria: null, continuous: false },
    });
    await setup.publish(ctx, blueprint, revision, {
      head,
      definition: {
        ...{ criteria: null, continuous: false },
        states: ["New", "Closed"].map((value) => ({ value, x: 0, y: 0 })),
        transitions: [
          {
            ...{ id: "close", name: "close", color: "blue", description: "", common: false },
            ...{ fromAll: false, from: ["New"], to: "Closed", x: 0, y: 0, during: [], after: [] },
            before: { owners: [{ kind: "record_owner" }], criteria: null },
          },
        ],
      },
    });
    const [made] = (await create("Cases", [{ Subject: "Süreç", Status: "New", ...CASE }])).results;
    const { results } = await call("updateRecords", {
      module: "Cases",
      records: [
        { id: made.id, Status: "Closed" },
        { id: made.id, Subject: "Süreçte" },
      ],
    });
    expect(results.map(({ status }: Answer) => status)).toEqual(["refused", "updated"]);
    expect(results[0].fields.Status[0]).toContain("blueprint");
    expect(await get("Cases", made.id)).toMatchObject({ Status: "New", Subject: "Süreçte" });
  });
});

describe("converting, deleting and what hangs on a record", () => {
  it("says of an error that is about no field what it is about", async () => {
    const [{ id }] = (await create("Leads", [{ Last_Name: "Aynı", Company: "Anda" }])).results;
    const answers = await Promise.all([call("convertLead", { id }), call("convertLead", { id })]);
    const refused = answers.flatMap((answer) => answer.refused ?? []);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toContain("converted");
    expect(refused[0]).not.toContain("may not see");
  });

  it("converts a lead once", async () => {
    const Email = "aday@example.test";
    const [{ id: account }] = (await create("Accounts", [{ Account_Name: "Aday Ltd." }])).results;
    const { id } = (
      await create("Leads", [{ Last_Name: "Şahin", Company: "Aday Ltd.", Email, City: "Van" }])
    ).results[0];
    const options = await call("getLeadConversionOptions", { id });
    expect(options).toMatchObject({ converted: false, accounts: [{ id: account }], contacts: [] });
    // Not the name, the account and the stage, which the conversion gives.
    expect(options.deal.required).toEqual(["Closing_Date"]);
    const wrong = await call("convertLead", { id, deal: { Amount: 10 } });
    expect(wrong.refused).toContain("Closing_Date");
    const made = await call("convertLead", {
      ...{ id, account: { id: account }, contact: { values: { Title: "Müdür" } } },
      ...{ deal: { Closing_Date: "2026-12-31", Amount: 1250.5 } },
      contact_role: options.contact_roles[0],
    });
    expect(made).toMatchObject({ converted: true, account_id: account });
    expect(await get("Contacts", made.contact_id)).toMatchObject({
      ...{ Last_Name: "Şahin", Email, Title: "Müdür", Mailing_City: "Van" },
    });
    expect(await get("Deals", made.deal_id)).toMatchObject({
      ...{ Deal_Name: "Aday Ltd.", Amount: 1250.5, Stage: options.deal.first_stage },
    });
    const again = await call("convertLead", { id });
    expect(again.refused).toContain(made.contact_id);
    expect((await call("getLeadConversionOptions", { id })).became.contact.id).toBe(
      made.contact_id,
    );
  });

  it("needs the right to create what a lead becomes", async () => {
    const { id } = (
      await create("Leads", [{ Last_Name: "Dur", Company: "Yeni", Owner: narrow.ctx.userId }])
    ).results[0];
    expect(await call("convertLead", { id }, narrow.token)).toHaveProperty("refused");
    expect((await get("Leads", id)).Converted__s).not.toBe(true);
  });

  it("moves records to the recycle bin and back", async () => {
    const { results } = await create("Vendors", [{ Vendor_Name: "Bir" }, { Vendor_Name: "İki" }]);
    const ids = results.map(({ id }: Answer) => id);
    const removed = await call("deleteRecords", { module: "Vendors", ids });
    expect(removed.results[1]).toEqual({ row: 2, id: ids[1], status: "deleted" });
    await expect(get("Vendors", ids[0])).rejects.toThrow();
    const twice = await call("deleteRecords", { module: "Vendors", ids });
    expect(rowsOf(twice)[0].message).toContain("in the recycle bin already");
    const { entries } = await call("getRecycleBinRecords", { module: "Vendors", per_page: 5 });
    expect(entries.map(({ record_id }: Answer) => record_id).sort()).toEqual([...ids].sort());
    const gone = await call("restoreRecycleBinRecords", { ids: [...ids, "1"] });
    expect(gone.refused).toContain("1 is not in the recycle bin");
    const back = entries.map(({ id }: Answer) => id);
    expect((await call("restoreRecycleBinRecords", { ids: back })).done).toBe(2);
    expect((await get("Vendors", ids[1])).Vendor_Name).toBe("İki");
    // The ids that the other tools answer do as well.
    await call("deleteRecords", { module: "Vendors", ids });
    expect((await call("restoreRecycleBinRecords", { ids })).done).toBe(2);
  });

  it("writes notes as plain text", async () => {
    const { id } = (await create("Accounts", [{ Account_Name: "Notlu" }])).results[0];
    const content = "Görüştük <b>dün</b>\nYarın ara & yaz";
    const input = { module: "Accounts", notes: [{ record_id: id, title: "Görüşme", content }] };
    const twice = { ...input, ...key() };
    await call("createNotes", twice);
    await call("createNotes", twice);
    const { records } = await call("getNotes", { module: "Accounts", id });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ Note_Title: "Görüşme", Note_Content: content });
    const missing = { module: "Accounts", notes: [{ record_id: "1", content: "x" }], ...key() };
    expect(rowsOf(await call("createNotes", missing))[0].status).toBe("refused");
  });

  it("adds and removes the tags a module has", async () => {
    const tags = getTagService(ctx);
    await tags.createTag("Leads", { name: "Önemli" });
    const { id } = (await create("Leads", [{ Last_Name: "Etiket", Company: "X" }])).results[0];
    const input = { module: "Leads", ids: [id, "1"], tags: ["önemli"] };
    const { results } = await call("postAddTags", input);
    expect(results.map(({ status }: Answer) => status)).toEqual(["tagged", "refused"]);
    expect((await tags.listRecordTags("Leads", id)).map(({ name }) => name)).toEqual(["Önemli"]);
    const unknown = { ...input, tags: ["Yok"] };
    expect((await call("postAddTags", unknown)).refused).toMatch(/create_missing.*Önemli/);
    // A new tag needs a record it can go to.
    const lost = await call("postAddTags", { ...unknown, ids: ["1"], create_missing: true });
    expect(lost.refused).toContain("refused");
    expect(await tags.listTags("Leads")).toHaveLength(1);
    expect((await call("postAddTags", { ...unknown, create_missing: true })).done).toBe(1);
    expect((await tags.listTags("Leads")).map(({ name }) => name)).toContain("Yok");
    await call("postRemoveTags", { ...unknown, ids: [id] });
    await call("postRemoveTags", { ...input, ids: [id] });
    expect(await tags.listRecordTags("Leads", id)).toEqual([]);
  });

  it("names the people and the organization", async () => {
    const { users, found } = await call("getUsers");
    expect(found).toBe(2);
    expect(users.find(({ you }: Answer) => you).id).toBe(ctx.userId);
    const { person, home_currency } = await call("getOrganization");
    expect(home_currency.code).toMatch(/^[A-Z]{3}$/);
    expect(person.now).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z|[+-]\d\d:\d\d)$/);
  });
});
