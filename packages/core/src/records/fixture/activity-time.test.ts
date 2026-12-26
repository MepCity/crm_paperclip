import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../../access";
import type { OrgContext } from "../../tenancy/types";
import { createFixtureRecordService } from "./index";

function setup() {
  const ctx: OrgContext = {
    orgId: randomUUID(),
    orgSlug: "activity-time",
    orgName: "Example",
    userId: "owner",
    role: "admin",
  };
  let time = "2026-12-01T10:00:00.000Z";
  const now = () => new Date(time);
  const at = (hour: string) => {
    time = `2026-12-01T${hour}:00:00.000Z`;
    return time;
  };
  const afterWrite = vi.fn(async () => {});
  const records = createFixtureRecordService(ctx, {
    now,
    writeObserver: { assertEditable: async () => {}, afterWrite },
  });
  return { ctx, now, at, records, afterWrite };
}

it("stamps only modules with activity time when records are edited", async () => {
  const { at, records } = setup();
  const a = await records.create("Accounts", { Account_Name: "Example" });
  const b = await records.create("Accounts", { Account_Name: "Other" });
  expect(a.fields.Last_Activity_Time).toBeNull();

  const first = at("11");
  const edited = await records.update("Accounts", a.id, { Phone: "1234567" });
  expect(edited.fields).toMatchObject({ Last_Activity_Time: first, Modified_Time: first });

  const second = at("12");
  await records.massUpdate("Accounts", [a.id, b.id], { Industry: "Technology" });
  for (const { id } of [a, b])
    expect((await records.get("Accounts", id)).fields).toMatchObject({
      Last_Activity_Time: second,
      Modified_Time: second,
    });
  at("11");
  const earlier = await records.update("Accounts", a.id, { Description: "Earlier clock" });
  expect(earlier.fields.Last_Activity_Time).toBe(second);
});

it("touches both activity parents silently, including a concealed parent, and leaves the time on delete", async () => {
  const { ctx, now, at, records, afterWrite } = setup();
  const account = await records.create("Accounts", { Account_Name: "Example" });
  const contact = await records.create("Contacts", { Last_Name: "Example" });
  const first = at("11");
  const task = await records.create("Tasks", {
    Subject: "Follow up",
    What_Id: { module: "Accounts", id: account.id },
    Who_Id: { module: "Contacts", id: contact.id },
  });
  const parents = async (time: string) => {
    for (const [module, original] of [
      ["Accounts", account],
      ["Contacts", contact],
    ] as const)
      expect((await records.get(module, original.id)).fields).toMatchObject({
        Last_Activity_Time: time,
        Modified_Time: original.fields.Modified_Time,
        Modified_By: original.fields.Modified_By,
      });
  };
  await parents(first);
  const accountHistory = async () =>
    (await records.history.list("Accounts", account.id, { perPage: 25 })).events.filter(
      ({ subject }) => subject.module === "Accounts",
    );
  const historyBefore = await accountHistory();
  const permissions = standardPermissions();
  permissions.modules.Accounts.view = false;
  const writer = { ...ctx, userId: "writer", role: "member" as const };
  const snapshot = buildAccessSnapshot({
    orgId: ctx.orgId,
    userId: writer.userId,
    version: 1,
    profile: { id: "p", kind: "standard", permissions },
    fieldRows: [],
    roles: [{ id: "role", name: "Role", parentRoleId: null, shareWithPeers: false }],
    members: [{ userId: writer.userId, roleId: "role", profileId: "p" }],
    groupMembers: [],
    defaults: [{ module: "Tasks", level: "public_read_write_delete" }],
    rules: [],
  });
  const limited = createFixtureRecordService(writer, {
    now,
    access: async () => snapshot,
    writeObserver: { assertEditable: async () => {}, afterWrite },
  });
  await expect(limited.get("Accounts", account.id)).rejects.toMatchObject({
    code: "permission_denied",
  });
  afterWrite.mockClear();

  const editedAt = at("12");
  const changed = await limited.update("Tasks", task.id, { Subject: "Followed up" });
  expect(JSON.stringify(changed.fields.What_Id ?? null)).not.toContain("Example");
  await parents(editedAt);
  expect(afterWrite).toHaveBeenCalledTimes(1);
  expect(afterWrite).toHaveBeenCalledWith(expect.objectContaining({ module: "Tasks" }));
  expect(await accountHistory()).toEqual(historyBefore);

  at("13");
  await records.delete("Tasks", [task.id]);
  await parents(editedAt);
  await expect(
    records.update(
      "Accounts",
      account.id,
      { Description: "Open editor" },
      {
        unmodifiedSince: {
          seconds: Date.parse(String(account.fields.Modified_Time)) / 1000,
          fraction: "",
        },
      },
    ),
  ).resolves.toMatchObject({ id: account.id });
});

it("touches a note's parent inside its write unit and discards touches when the unit fails", async () => {
  const { at, records } = setup();
  const account = await records.create("Accounts", { Account_Name: "Example" });
  const Parent_Id = { module: "Accounts", id: account.id };
  at("11");
  await expect(
    records.atomically(async () => {
      await records.create("Notes", { Parent_Id, Note_Content: "Do not keep" });
      throw new Error("Abort the unit");
    }),
  ).rejects.toThrow("Abort the unit");
  expect((await records.get("Accounts", account.id)).fields.Last_Activity_Time).toBeNull();

  const note = await records.create("Notes", { Parent_Id, Note_Content: "First entry" });
  const last = at("12");
  const older = "2026-12-01T11:30:00.000Z";
  await records.atomically(async () => {
    await records.update("Notes", note.id, { Note_Content: "Edited" });
    await records.create(
      "Notes",
      { Parent_Id, Note_Content: "Earlier entry" },
      {
        sourceTimes: { createdTime: older },
      },
    );
  });
  expect((await records.get("Accounts", account.id)).fields.Last_Activity_Time).toBe(last);
});

it("lets an explicit source timestamp replace an earlier touch in the same unit", async () => {
  const { at, records } = setup();
  const parent = await records.create("Accounts", { Account_Name: "Example" });
  const mapped = "2024-12-01T12:00:00.000Z";
  at("11");
  await records.atomically(async () => {
    await records.create("Notes", {
      Parent_Id: { module: "Accounts", id: parent.id },
      Note_Content: "Touches parent",
    });
    await records.update("Accounts", parent.id, {}, { sourceTimes: { lastActivityTime: mapped } });
  });
  expect((await records.get("Accounts", parent.id)).fields.Last_Activity_Time).toBe(mapped);
});

it("skips a parent that is in the recycle bin when the touch would commit", async () => {
  const { at, records } = setup();
  const parent = await records.create("Accounts", { Account_Name: "Example" });
  at("11");
  await records.atomically(async () => {
    await records.create("Notes", {
      Parent_Id: { module: "Accounts", id: parent.id },
      Note_Content: "Touches parent",
    });
    await records.delete("Accounts", [parent.id]);
  });
  const entry = (await records.recycleBin.list()).entries.find(
    ({ recordId }) => recordId === parent.id,
  );
  if (!entry) throw new Error("Missing recycle bin entry");
  await records.recycleBin.restore([entry.id]);
  expect((await records.get("Accounts", parent.id)).fields.Last_Activity_Time).toBeNull();
});

it.each([
  [
    "Calls",
    { Call_Type: "Outbound", Call_Start_Time: "2026-11-30T11:00:00.000Z", Call_Duration: "05:00" },
  ],
  [
    "Events",
    {
      Event_Title: "Meeting",
      Meeting_Venue__s: "In-office",
      Start_DateTime: "2026-12-02T09:00:00.000Z",
      End_DateTime: "2026-12-02T10:00:00.000Z",
    },
  ],
] as const)("touches the related record on %s create and edit", async (module, input) => {
  const { at, records } = setup();
  const account = await records.create("Accounts", { Account_Name: "Example" });
  const first = at("11");
  const row = await records.create(module, {
    ...input,
    What_Id: { module: "Accounts", id: account.id },
  });
  expect((await records.get("Accounts", account.id)).fields.Last_Activity_Time).toBe(first);
  const last = at("12");
  await records.update(module, row.id, { Description: "Revised" });
  expect((await records.get("Accounts", account.id)).fields.Last_Activity_Time).toBe(last);
});

it("does not publish a touch for a refused activity while the unit continues", async () => {
  const { ctx, now, at, records } = setup();
  const account = await records.create("Accounts", { Account_Name: "Example" });
  const blocked = createFixtureRecordService(ctx, {
    now,
    writeObserver: {
      assertEditable: async () => {},
      submit: async () => {
        throw new Error("Refused activity");
      },
      afterWrite: async () => {},
    },
  });
  at("11");
  await blocked.atomically(async () => {
    await expect(
      blocked.create("Tasks", {
        Subject: "Refused",
        What_Id: { module: "Accounts", id: account.id },
      }),
    ).rejects.toThrow("Refused activity");
  });
  expect((await records.get("Accounts", account.id)).fields.Last_Activity_Time).toBeNull();
});
