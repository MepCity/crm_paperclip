import { createHash, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { ProfilePermissions } from "../access";
import { buildAccessSnapshot, standardPermissions } from "../access";
import type { RecordInput } from "../records/contract";
import { createFixtureRecordService } from "../records/fixture";
import type { OrgContext } from "../tenancy/types";
import { serializeCsv } from "./csv";
import { createTransferService } from "./service";

const link = (module: string, id: string) => ({ module, id });

/** Two accounts from a file, the second below the first, and what people added to them since. */
async function imported() {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "undo",
    orgName: "Undo",
    userId: "admin",
    role: "admin",
  };
  const records = createFixtureRecordService(ctx);
  let acting = records;
  const service = createTransferService({
    records: () => acting,
    authorize: async () => {},
    listActors: async () => [{ id: ctx.userId, name: "Admin" }],
  });
  const { uploadId } = await service.previewImport(ctx, "Accounts", {
    name: "accounts.csv",
    bytes: new TextEncoder().encode(serializeCsv(["Account_Name"], [["One"], ["Two"]])),
    charset: "UTF-8",
  });
  const job = await service.runImport(ctx, "Accounts", uploadId, {
    mode: "add",
    ignoreEmptyOnUpdate: false,
    mapping: [{ field: "Account_Name", column: 0 }],
    defaults: [],
  });
  const all = await records.readAll("Accounts", { fields: ["id", "Account_Name"] });
  const idOf = (name: string) => all.find(({ fields }) => fields.Account_Name === name)?.id ?? "";
  const [one, two] = [idOf("One"), idOf("Two")];
  const add = async (module: string, fields: RecordInput) =>
    (await records.create(module, fields)).id;
  const deal = (account: string) =>
    add("Deals", {
      Deal_Name: "Later",
      Closing_Date: "2027-06-01",
      Stage: "Qualification",
      Account_Name: link("Accounts", account),
    });
  const exists = async (module: string, id: string) =>
    records.get(module, id).then(
      () => true,
      () => false,
    );
  const as = (change: (permissions: ProfilePermissions) => void) => {
    const permissions = structuredClone(standardPermissions()) as ProfilePermissions;
    change(permissions);
    const snapshot = buildAccessSnapshot({
      orgId: ctx.orgId,
      userId: ctx.userId,
      version: 1,
      profile: { id: "p", kind: "standard", permissions },
      fieldRows: [],
      roles: [{ id: "ceo", name: "CEO", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: ctx.userId, roleId: "ceo", profileId: "p" }],
      groupMembers: [],
      defaults: [],
      rules: [],
    });
    acting = createFixtureRecordService(ctx, { access: async () => snapshot });
  };
  return { ctx, service, job, records, one, two, add, deal, exists, as };
}

it("counts each other record once and never the ones of the import", async () => {
  const s = await imported();
  await s.records.update("Accounts", s.two, { Parent_Account: link("Accounts", s.one) });
  const contact = await s.add("Contacts", {
    Last_Name: "Later",
    Account_Name: link("Accounts", s.one),
  });
  const deal = await s.deal(s.one);
  // It hangs on the contact and on the other account, and both go.
  const task = await s.add("Tasks", {
    Subject: "Call",
    Who_Id: link("Contacts", contact),
    What_Id: link("Accounts", s.two),
  });
  const effect = await s.service.previewUndo(s.ctx, s.job.id);
  const counts = Object.fromEntries(effect.related.map(({ module, count }) => [module, count]));
  expect(effect.imported).toBe(2);
  expect(effect).not.toHaveProperty("hidden");
  expect(counts).toEqual({ Contacts: 1, Deals: 1, Tasks: 1 });
  expect(await s.exists("Deals", deal)).toBe(true);

  await expect(s.service.undoImport(s.ctx, s.job.id)).rejects.toMatchObject({
    code: "undo_unconfirmed",
    messageKey: "undoTakesOthers",
  });
  expect(await s.exists("Accounts", s.one)).toBe(true);
  const done = await s.service.undoImport(s.ctx, s.job.id, effect.fingerprint);
  expect(done.status).toBe("undone");
  for (const [module, id] of [
    ["Accounts", s.one],
    ["Accounts", s.two],
    ["Contacts", contact],
    ["Deals", deal],
    ["Tasks", task],
  ] as const)
    expect(await s.exists(module, id), module).toBe(false);
});

it("counts the history another file brought, but not what the service wrote itself", async () => {
  const s = await imported();
  const importer = createFixtureRecordService(s.ctx, { source: "import" });
  const { id: deal } = await importer.create("Deals", {
    ...{ Deal_Name: "Later", Closing_Date: "2027-06-01", Stage: "Qualification" },
    Account_Name: link("Accounts", s.one),
  });
  const before = await s.service.previewUndo(s.ctx, s.job.id);
  expect(before.related).toEqual([{ module: "Deals", count: 1 }]);
  const row = (stage: string, day: string) => [deal, stage, "admin", `2026-08-${day}T10:00:00Z`];
  const preview = await s.service.previewImport(s.ctx, "DealHistory", {
    name: "history.csv",
    bytes: new TextEncoder().encode(
      serializeCsv(
        ["Potential_Name", "Stage", "Modified_By", "Modified_Time"],
        [row("First", "01"), row("Second", "02")],
      ),
    ),
    charset: "UTF-8",
  });
  const job = await s.service.runImport(s.ctx, "DealHistory", preview.uploadId, {
    mode: "add",
    mapping: preview.suggestedMapping,
    defaults: [],
    ignoreEmptyOnUpdate: false,
  });
  expect(job.counts).toMatchObject({ created: 2, errors: 0 });
  const after = await s.service.previewUndo(s.ctx, s.job.id);
  expect(after.related).toHaveLength(2);
  expect(after.related).toContainEqual({
    module: "DealHistory",
    count: 2,
    label: "Stage History",
  });
  await expect(s.service.undoImport(s.ctx, s.job.id, before.fingerprint)).rejects.toMatchObject({
    code: "undo_unconfirmed",
    messageKey: "undoChanged",
  });
  expect(await s.exists("Deals", deal)).toBe(true);
  await s.service.undoImport(s.ctx, s.job.id, after.fingerprint);
  expect(await s.exists("Deals", deal)).toBe(false);
});

it("deletes nothing when more would go than was confirmed, and counts anew", async () => {
  const s = await imported();
  const shown = await s.service.previewUndo(s.ctx, s.job.id);
  expect(shown).toMatchObject({ imported: 2, related: [] });
  const deal = await s.deal(s.one);
  await expect(s.service.undoImport(s.ctx, s.job.id, shown.fingerprint)).rejects.toMatchObject({
    code: "undo_unconfirmed",
    messageKey: "undoChanged",
  });
  expect(await s.exists("Accounts", s.two)).toBe(true);
  expect(await s.exists("Deals", deal)).toBe(true);
  // The same number of records, but another one.
  const counted = await s.service.previewUndo(s.ctx, s.job.id);
  await s.records.delete("Deals", [deal]);
  await s.deal(s.one);
  const swapped = await s.service.previewUndo(s.ctx, s.job.id);
  expect(swapped.related).toEqual(counted.related);
  await expect(s.service.undoImport(s.ctx, s.job.id, counted.fingerprint)).rejects.toMatchObject({
    code: "undo_unconfirmed",
  });
  await s.service.undoImport(s.ctx, s.job.id, swapped.fingerprint);
  expect(await s.exists("Accounts", s.one)).toBe(false);
});

it("counts only what is still there and needs no confirmation when nothing else goes", async () => {
  const s = await imported();
  await s.records.delete("Accounts", [s.one]);
  expect(await s.service.previewUndo(s.ctx, s.job.id)).toMatchObject({ imported: 1, related: [] });
  expect((await s.service.undoImport(s.ctx, s.job.id)).status).toBe("undone");
  await expect(s.service.previewUndo(s.ctx, s.job.id)).rejects.toMatchObject({
    code: "not_undoable",
  });
});

it("says that there are records the reader may not see, but not which", async () => {
  const s = await imported();
  const deal = await s.deal(s.one);
  s.as(({ modules }) => {
    for (const action of Object.keys(modules.Deals ?? {}))
      Object.assign(modules.Deals as object, { [action]: false });
  });
  const effect = await s.service.previewUndo(s.ctx, s.job.id);
  expect(effect).toMatchObject({ hidden: true, related: [] });
  expect(effect.refusal?.key).toBe("relatedNotDeletable");
  expect(JSON.stringify(effect)).not.toContain("Deals");
  // Trying the ids of hidden records does not lead to the fingerprint, which stays the same.
  const guess = [`Accounts:${s.one}`, `Accounts:${s.two}`, `Deals:${deal}`].sort();
  for (const tried of [
    [s.job.id, guess],
    [s.ctx.orgId, s.job.id, guess],
  ])
    expect(createHash("sha256").update(JSON.stringify(tried)).digest("hex")).not.toBe(
      effect.fingerprint,
    );
  expect((await s.service.previewUndo(s.ctx, s.job.id)).fingerprint).toBe(effect.fingerprint);
  await expect(s.service.undoImport(s.ctx, s.job.id)).rejects.toMatchObject({
    code: "undo_unconfirmed",
  });
  await expect(s.service.undoImport(s.ctx, s.job.id, effect.fingerprint)).rejects.toMatchObject({
    code: "permission_denied",
  });
  expect(await s.exists("Accounts", s.two)).toBe(true);
});
