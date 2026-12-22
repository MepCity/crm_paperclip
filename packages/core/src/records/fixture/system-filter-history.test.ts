import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { RecordLockedError, ValidationError } from "../../errors";
import { createFixtureRecordService } from "./index";

const period = { from: "2026-10-01T00:00:00Z", to: "2026-10-02T00:00:00Z" };
const context = () => ({
  orgId: randomUUID(),
  orgSlug: "related-history",
  orgName: "Synthetic",
  userId: "user",
  role: "admin" as const,
});
describe("system filter seeded locks", () => {
  it.each([
    ["Campaigns", "Campaign_Name", ["210000000000000249", "210000000000000000"]],
    [
      "Calls",
      "Subject",
      ["150000000000000249", "150000000000000001", "150000000000000000", "150000000000000003"],
    ],
    ["Events", "Event_Title", ["130000000000000249", "130000000000000245", "130000000000000244"]],
  ] as const)(
    "keeps %s detail fixtures editable while retaining locked records",
    async (module, field, detailIds) => {
      const service = createFixtureRecordService(context());
      const viewId = (await service.listViews(module)).find((view) => view.isDefault)?.id ?? "";
      const locked = await service.list(module, {
        viewId,
        page: 1,
        perPage: 100,
        systemFilters: { locked: { locked: true } },
      });
      expect(locked.records.length).toBeGreaterThan(0);
      for (const record of locked.records) {
        expect(detailIds).not.toContain(record.id);
        expect(record.fields).not.toHaveProperty("Locked__s");
        expect((await service.get(module, record.id)).fields).not.toHaveProperty("Locked__s");
        await expect(
          service.update(module, record.id, { [field]: "Blocked edit" }),
        ).rejects.toBeInstanceOf(RecordLockedError);
      }
      for (const id of detailIds) {
        const updated = await service.update(module, id, { [field]: "Editable detail fixture" });
        expect(updated.fields[field]).toBe("Editable detail fixture");
      }
    },
  );
});

describe("system filter related history", () => {
  it("evaluates child create, update, delete and reparent events", async () => {
    let time = period.from;
    const service = createFixtureRecordService(context(), { now: () => new Date(time) });
    const a = await service.create("Leads", { Last_Name: "Parent", Company: "Synthetic" });
    const b = await service.create("Leads", { Last_Name: "Other", Company: "Synthetic" });
    time = "2026-10-01T12:00:00Z";
    const task = await service.create("Tasks", {
      Subject: "Synthetic task",
      Who_Id: { module: "Leads", id: a.id },
    });
    const count = (action: "added" | "updated" | "deleted") =>
      service.count("Leads", {
        viewId: "all-leads",
        systemFilters: { relatedRecordsAction: { module: "Tasks", action, period } },
      });
    expect(await count("added")).toBe(1);
    expect(await count("updated")).toBe(0);
    await service.update("Tasks", task.id, { Subject: "Changed task" });
    expect(await count("updated")).toBe(1);
    await service.update("Tasks", task.id, { Who_Id: { module: "Leads", id: b.id } });
    expect(await count("added")).toBe(2);
    expect(await count("deleted")).toBe(1);
    await service.delete("Tasks", [task.id]);
    expect(await count("deleted")).toBe(2);
  });
  it("retains historical touches after note deletion and never exposes unreadable parents", async () => {
    const ctx = context();
    const service = createFixtureRecordService(ctx, { now: () => new Date(period.from) });
    const parent = await service.create("Leads", { Last_Name: "Parent", Company: "Synthetic" });
    const note = await service.create("Notes", {
      Parent_Id: { module: "Leads", id: parent.id },
      Note_Content: "Synthetic",
    });
    const query = {
      viewId: "all-leads",
      systemFilters: { relatedRecordsAction: { module: "Notes", action: "added", period } },
    } as const;
    expect(await service.count("Leads", query)).toBe(1);
    const denied = createFixtureRecordService(ctx, {
      canReadRecord: (_module, id) => id !== parent.id,
    });
    expect(await denied.count("Leads", query)).toBe(0);
    await service.delete("Notes", [note.id]);
    expect(await service.count("Leads", query)).toBe(1);
    expect(
      (await service.history.list("Leads", parent.id, { perPage: 25 })).events.some(
        (event) => event.kind === "note_added",
      ),
    ).toBe(false);
  });
  it("records attachments only after publication and rolls back failed history appends", async () => {
    const ctx = context();
    const options = { now: () => new Date(period.from) };
    const service = createFixtureRecordService(ctx, options);
    const parent = await service.create("Leads", { Last_Name: "Parent", Company: "Synthetic" });
    const attachment = await service.create("Attachments", {
      Parent_Id: { module: "Leads", id: parent.id },
      File_Name: "example.pdf",
      Size: "12",
    });
    const count = (action: "added" | "deleted") =>
      service.count("Leads", {
        viewId: "all-leads",
        systemFilters: { relatedRecordsAction: { module: "Attachments", action, period } },
      });
    const data = {
      storageKey: "opaque-key",
      checksum: "synthetic-checksum",
      mediaType: "application/pdf",
    };
    expect(await count("added")).toBe(0);
    const fail = createFixtureRecordService(ctx, {
      ...options,
      beforeHistoryAppend: () => {
        throw new Error("append failed");
      },
    });
    expect(() => fail.attachmentLifecycle.publish(attachment.id, data)).toThrow("append failed");
    expect(service.attachmentLifecycle.isReady(attachment.id)).toBe(false);
    expect(await count("added")).toBe(0);
    service.attachmentLifecycle.publish(attachment.id, data);
    expect(await count("added")).toBe(1);
    expect(await count("deleted")).toBe(0);
    await service.delete("Attachments", [attachment.id]);
    expect(await count("deleted")).toBe(1);
  });
  it("serves note and attachment events from the parent stream with the ADR rules", async () => {
    const ctx = context();
    const options = { now: () => new Date(period.from) };
    const service = createFixtureRecordService(ctx, options);
    const parent = await service.create("Leads", { Last_Name: "Parent", Company: "Synthetic" });
    const stream = async (kind: string) =>
      (await service.history.list("Leads", parent.id, { perPage: 50 })).events.filter(
        (e) => e.kind === kind,
      );
    const failing = createFixtureRecordService(ctx, {
      ...options,
      beforeHistoryAppend: () => {
        throw new Error("append failed");
      },
    });
    await expect(
      failing.create("Notes", { Parent_Id: { module: "Leads", id: parent.id }, Note_Content: "x" }),
    ).rejects.toThrow("append failed");
    expect(await stream("note_added")).toHaveLength(0);

    const note = await service.create("Notes", {
      Parent_Id: { module: "Leads", id: parent.id },
      Note_Content: "Body",
    });
    await service.update("Notes", note.id, { Note_Content: "Edited" });
    expect(await stream("note_added")).toHaveLength(1);
    await service.delete("Notes", [note.id]);
    expect(await stream("note_added")).toHaveLength(0);

    const attachment = await service.create("Attachments", {
      Parent_Id: { module: "Leads", id: parent.id },
      File_Name: "tombstone.pdf",
      Size: "12",
    });
    expect(await stream("attachment_added")).toHaveLength(0);
    service.attachmentLifecycle.publish(attachment.id, {
      storageKey: "opaque-key",
      checksum: "synthetic-checksum",
      mediaType: "application/pdf",
    });
    expect(await stream("attachment_added")).toHaveLength(1);
    await service.delete("Attachments", [attachment.id]);
    const deleted = await stream("attachment_deleted");
    expect(deleted).toHaveLength(1);
    expect(deleted[0]?.subject.name).toBe("tombstone.pdf");
    expect(await stream("attachment_added")).toHaveLength(1);
  });
  it("hides attachment events of a deleted note and denied attachment tombstones", async () => {
    const ctx = context();
    const now = () => new Date(period.from);
    let denyAttachments = false;
    const service = createFixtureRecordService(ctx, {
      now,
      canReadRecord: (module) => !(denyAttachments && module === "Attachments"),
    });
    const parent = await service.create("Leads", { Last_Name: "Parent", Company: "Synthetic" });
    const note = await service.create("Notes", {
      Parent_Id: { module: "Leads", id: parent.id },
      Note_Content: "Body",
    });
    const publish = async (ref: { module: string; id: string }, file: string) => {
      const a = await service.create("Attachments", {
        Parent_Id: ref,
        File_Name: file,
        Size: "1",
      });
      service.attachmentLifecycle.publish(a.id, {
        storageKey: `k${file.replace(/\W/g, "")}`,
        checksum: "c",
        mediaType: "application/pdf",
      });
      return a;
    };
    const nested = await publish({ module: "Notes", id: note.id }, "nested.pdf");
    const direct = await publish({ module: "Leads", id: parent.id }, "direct.pdf");
    await service.delete("Attachments", [direct.id]);
    const kinds = async () =>
      (await service.history.list("Leads", parent.id, { perPage: 50 })).events
        .filter((e) => e.kind.startsWith("attachment_"))
        .map((e) => `${e.kind}:${e.subject.name}`);
    expect(await kinds()).toContain("attachment_added:nested.pdf");
    await service.delete("Attachments", [nested.id]);
    await service.delete("Notes", [note.id]);
    expect(await kinds()).toEqual(
      expect.not.arrayContaining(["attachment_added:nested.pdf", "attachment_deleted:nested.pdf"]),
    );
    expect(await kinds()).toEqual(
      expect.arrayContaining(["attachment_added:direct.pdf", "attachment_deleted:direct.pdf"]),
    );
    denyAttachments = true;
    expect(await kinds()).toEqual([]);
  });
  it("hides attachment events of an unreadable note", async () => {
    const ctx = context();
    let denied = "";
    const service = createFixtureRecordService(ctx, {
      now: () => new Date(period.from),
      canReadRecord: (_module, id) => id !== denied,
    });
    const parent = await service.create("Leads", { Last_Name: "Parent", Company: "Synthetic" });
    const note = await service.create("Notes", {
      Parent_Id: { module: "Leads", id: parent.id },
      Note_Content: "Body",
    });
    const a = await service.create("Attachments", {
      Parent_Id: { module: "Notes", id: note.id },
      File_Name: "nested.pdf",
      Size: "1",
    });
    service.attachmentLifecycle.publish(a.id, {
      storageKey: "knested",
      checksum: "c",
      mediaType: "application/pdf",
    });
    const names = async () =>
      (await service.history.list("Leads", parent.id, { perPage: 50 })).events
        .filter((e) => e.kind === "attachment_added")
        .map((e) => e.subject.name);
    expect(await names()).toEqual(["nested.pdf"]);
    denied = note.id;
    expect(await names()).toEqual([]);
  });
  it("moves a note's original event with its parent during merge", async () => {
    const ctx = context();
    const service = createFixtureRecordService(ctx, { now: () => new Date(period.from) });
    const master = await service.create("Leads", { Last_Name: "Master", Company: "Synthetic" });
    const other = await service.create("Leads", { Last_Name: "Other", Company: "Synthetic" });
    await service.create("Notes", {
      Parent_Id: { module: "Leads", id: other.id },
      Note_Content: "Synthetic",
    });
    await service.merge("Leads", { masterId: master.id, duplicateIds: [other.id], values: {} });
    const page = await service.list("Leads", {
      viewId: "all-leads",
      page: 1,
      perPage: 10,
      systemFilters: { relatedRecordsAction: { module: "Notes", action: "added", period } },
    });
    expect(page.records.map((r) => r.id)).toEqual([master.id]);
  });
  it("projects live note content without storing bodies or hiding the existing timeline row", async () => {
    const ctx = context();
    const service = createFixtureRecordService(ctx, {
      now: () => new Date(period.from),
      beforeHistoryAppend: (events) => {
        for (const event of events.filter((e) => e.kind === "note_added"))
          expect(event.payload).toBeNull();
      },
    });
    const parent = await service.create("Leads", { Last_Name: "Parent", Company: "Synthetic" });
    const note = await service.create("Notes", {
      Parent_Id: { module: "Leads", id: parent.id },
      Note_Content: "Original note",
      Note_Title: "Original title",
    });
    const first = (await service.history.list("Leads", parent.id, { perPage: 25 })).events.find(
      (e) => e.kind === "note_added",
    );
    expect(first).toMatchObject({
      subject: { name: "Original title" },
      payload: { body: "Original note" },
    });
    await service.update("Notes", note.id, {
      Note_Content: "Edited note",
      Note_Title: "Edited title",
    });
    const next = (await service.history.list("Leads", parent.id, { perPage: 25 })).events.filter(
      (e) => e.kind === "note_added",
    );
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({
      id: first?.id,
      occurredAt: first?.occurredAt,
      subject: { name: "Edited title" },
      payload: { body: "Edited note" },
    });
    const hidden = createFixtureRecordService(ctx, {
      canReadField: (module) => module !== "Notes",
    });
    expect(
      (await hidden.history.list("Leads", parent.id, { perPage: 25 })).events.find(
        (e) => e.kind === "note_added",
      ),
    ).toMatchObject({ payload: { body: "" } });
  });
  it("treats an empty system filter as absent", async () => {
    const ctx = context();
    const service = createFixtureRecordService(ctx, { canReadRecord: () => false });
    const count = await service.count("Leads", { viewId: "all-leads" });
    expect(await service.count("Leads", { viewId: "all-leads", systemFilters: {} })).toBe(count);
  });
  it("validates live organization membership and registered related modules", async () => {
    const ctx = context();
    let members = [ctx.userId];
    const service = createFixtureRecordService(ctx, { listMemberIds: async () => members });
    const query = {
      viewId: "all-leads",
      systemFilters: { touched: { actorIds: [ctx.userId], period } },
    };
    expect(await service.count("Leads", query)).toBe(0);
    members = [];
    await expect(service.count("Leads", query)).rejects.toBeInstanceOf(ValidationError);
    await expect(
      service.count("Campaigns", {
        viewId: "all-campaigns",
        systemFilters: { relatedRecordsAction: { module: "Tasks", action: "added", period } },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("account timeline", () => {
  it("shows a contact and a deal linked to the account, and a contact moved away", async () => {
    const service = createFixtureRecordService(context());
    const account = await service.create("Accounts", { Account_Name: `Timeline ${randomUUID()}` });
    const other = await service.create("Accounts", { Account_Name: `Other ${randomUUID()}` });
    const ref = { module: "Accounts", id: account.id };
    const contact = await service.create("Contacts", { Last_Name: "Linked", Account_Name: ref });
    await service.create("Deals", {
      Deal_Name: "Linked Deal",
      Account_Name: ref,
      Stage: "Qualification",
      Closing_Date: "2027-01-05",
    });
    await service.update("Contacts", contact.id, {
      Account_Name: { module: "Accounts", id: other.id },
    });
    const history = await service.history.list("Accounts", account.id, { perPage: 10 });
    expect(history.events.slice(0, 3)).toMatchObject([
      { kind: "related_record_removed", subject: { module: "Contacts", name: "Linked" } },
      { kind: "related_record_added", subject: { module: "Deals", name: "Linked Deal" } },
      { kind: "related_record_added", subject: { module: "Contacts", name: "Linked" } },
    ]);
    const moved = await service.history.list("Accounts", other.id, { perPage: 10 });
    expect(moved.events[0]).toMatchObject({
      kind: "related_record_added",
      subject: { module: "Contacts" },
    });
  });
});
