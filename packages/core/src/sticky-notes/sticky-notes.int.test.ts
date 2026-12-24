import { closeDb, createDb, type Database } from "@crm/db";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { JobCatalog, PostgresJobQueue } from "../jobs";
import { NotificationService } from "../notifications";
import { removeMember, withOrg } from "../tenancy";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { forgetInStickyNotes } from "./forget";
import { STICKY_NOTE_LIMITS, StickyNotes, stickyNoteJobDefinitions } from "./index";

let db: Database;
beforeAll(() => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
});
afterAll(async () => {
  if (db) await closeDb(db);
});

const jobQueue = new PostgresJobQueue(new JobCatalog(stickyNoteJobDefinitions));
const sendMail = vi.fn(async (): Promise<"queued" | "not_sent"> => "not_sent");
let now = new Date("2030-01-01T10:00:00Z");
const notes = new StickyNotes({ jobQueue, sendMail, now: () => now });
const place = { color: "yellow", x: 10, y: 20, width: 260, height: 220 };
const organization = async () => {
  const { ctx: admin } = await createTestOrganization();
  return { admin, member: (await addAccessTestMember(admin)).ctx };
};

it("keeps the text, the colour, the place and the state of a note", async () => {
  const { member } = await organization();
  const first = await notes.create(member, place);
  const second = await notes.create(member, { ...place, color: "blue" });
  expect(second.z).toBeGreaterThan(first.z);
  const written = await notes.change(member, first.id, {
    body: "<b>Şubat</b> planı<script>x</script>",
    revision: 1,
    x: 400,
    width: 500,
    minimized: true,
    front: true,
    color: "pink",
  });
  expect(written).toMatchObject({
    body: "<b>Şubat</b> planı",
    text: "Şubat planı",
    x: 400,
    y: 20,
    width: 500,
    color: "pink",
    minimized: true,
    revision: 2,
  });
  expect(written.z).toBeGreaterThan(second.z);
  expect(await notes.list(member)).toEqual([written, second]);
  await notes.remove(member, first.id);
  expect((await notes.list(member)).map(({ id }) => id)).toEqual([second.id]);
});

it("does not overwrite a text that another window changed", async () => {
  const { member } = await organization();
  const { id } = await notes.create(member, place);
  await notes.change(member, id, { body: "one", revision: 1 });
  await expect(notes.change(member, id, { body: "two", revision: 1 })).rejects.toThrow(
    ConflictError,
  );
  // Where it lies is no matter of the text.
  await notes.change(member, id, { x: 1 });
  expect((await notes.list(member))[0]).toMatchObject({ body: "one", x: 1, revision: 2 });
});

it("shows a note to nobody but its owner", async () => {
  const { admin, member } = await organization();
  const { ctx: other } = await createTestOrganization();
  const { id } = await notes.create(member, place);
  for (const ctx of [admin, other, { ...member, orgId: other.orgId }]) {
    expect(await notes.list(ctx)).toEqual([]);
    await expect(notes.change(ctx, id, { x: 1 })).rejects.toThrow(NotFoundError);
    await notes.remove(ctx, id);
  }
  expect(await notes.list(member)).toHaveLength(1);
});

it("refuses the 21st note and more than 2,000 characters", async () => {
  const { member } = await organization();
  const made = await Promise.allSettled(
    Array.from({ length: STICKY_NOTE_LIMITS.notes + 2 }, () => notes.create(member, place)),
  );
  expect(made.filter(({ status }) => status === "fulfilled")).toHaveLength(20);
  const [note] = await notes.list(member);
  const id = note?.id ?? "";
  const body = `<b>${"a".repeat(2000)}</b>`;
  expect((await notes.change(member, id, { body, revision: 1 })).text).toHaveLength(2000);
  await expect(notes.change(member, id, { body: `${body}b`, revision: 2 })).rejects.toThrow(
    ValidationError,
  );
  // Short enough as it is sent, too long as it is kept.
  const markup = "<p style=color:#fff>".repeat(2_900);
  await expect(notes.change(member, id, { body: markup, revision: 2 })).rejects.toThrow(
    ValidationError,
  );
});

it("gives a reminder once, to the owner, and not one that was moved or taken back", async () => {
  const { admin, member } = await organization();
  const { id } = await notes.create(member, place);
  await notes.change(member, id, { body: "Private words", revision: 1 });
  await expect(notes.change(member, id, { remindAt: "2029-12-31T00:00:00Z" })).rejects.toThrow(
    ValidationError,
  );
  const early = new Date("2030-01-01T11:00:00Z");
  const late = new Date("2030-01-01T12:00:00Z");
  const ref = (at: Date) => String(at.getTime() / 1000);
  await notes.change(member, id, { remindAt: early.toISOString() });
  await notes.change(member, id, { remindAt: late.toISOString() });
  const jobs = await withOrg(member, (tx) =>
    tx.execute("SELECT payload FROM jobs WHERE kind = 'sticky_note_reminder' ORDER BY run_at"),
  );
  expect(jobs.rows.map(({ payload }) => payload)).toEqual([
    { noteId: id, dueRef: ref(early) },
    { noteId: id, dueRef: ref(late) },
  ]);
  now = late;
  sendMail.mockClear();
  expect(await notes.remind(member.orgId, id, ref(early))).toBe(false);
  expect(await notes.remind(member.orgId, id, ref(late))).toBe(true);
  expect(await notes.remind(member.orgId, id, ref(late))).toBe(false);
  expect(sendMail).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ userId: member.userId }),
    expect.objectContaining({ text: "Private words" }),
  );
  const bell = new NotificationService();
  const { items } = await bell.list(member);
  expect(items).toMatchObject([
    { kind: "sticky_note", subject: { noteId: id, emailNotSent: true } },
  ]);
  expect(JSON.stringify(items)).not.toContain("Private words");
  expect((await bell.list(admin)).items).toEqual([]);
  expect((await notes.list(member))[0]).toMatchObject({ reminderSeen: false });
  expect(await notes.change(member, id, { reminderSeen: true })).toMatchObject({
    remindedAt: late.toISOString(),
    reminderSeen: true,
  });
  now = new Date("2030-01-01T10:00:00Z");
  await notes.change(member, id, { remindAt: late.toISOString() });
  await notes.change(member, id, { remindAt: null });
  expect(await notes.remind(member.orgId, id, ref(late))).toBe(false);
});

it("loses the notes of a member who is removed and those that name an erased person", async () => {
  const { admin, member } = await organization();
  const write = async (ctx: typeof admin, body: string) => {
    const { id } = await notes.create(ctx, place);
    await notes.change(ctx, id, { body, revision: 1 });
  };
  await write(admin, "ZEYNEP <b>IŞIK</b> aranacak");
  await write(admin, "mail: z.isik@example.test");
  await write(admin, "Zeynep");
  await write(member, "Mine");
  await withOrg(admin, (tx) =>
    forgetInStickyNotes(tx, admin.orgId, ["z.isik@example.test", "Zeynep Işık"]),
  );
  expect((await notes.list(admin)).map(({ text }) => text)).toEqual(["Zeynep"]);
  expect(await notes.list(member)).toHaveLength(1);
  await removeMember(admin, { userId: member.userId });
  expect(await notes.list(member)).toEqual([]);
});
