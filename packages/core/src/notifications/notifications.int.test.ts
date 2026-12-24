import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { ValidationError } from "../errors";
import { withOrg } from "../tenancy";
import { addTestMember, createTestOrganization } from "../testing";
import { getNotificationService } from "./index";
import { NOTIFICATION_KINDS } from "./types";

describe("notification list filters", () => {
  it("lists the unread reminders of the reminders window, one dismissed at a time", async () => {
    const { ctx: admin } = await createTestOrganization();
    const member = (await addTestMember(admin, "member")).ctx;
    const notes = getNotificationService();
    const send = (kind: "activity_reminder" | "mention", title: string) =>
      withOrg(admin, (tx) =>
        notes.notify(tx, admin.orgId, {
          recipients: [member.userId],
          kind,
          subject: { recordModule: "Calls", recordId: title, title },
          actorUserId: null,
        }),
      );
    await send("activity_reminder", "first call");
    await send("mention", "a post");
    await send("activity_reminder", "second call");
    const due = () => notes.list(member, { kind: "activity_reminder", unread: true });
    expect((await due()).items.map((item) => item.subject.title)).toEqual([
      "second call",
      "first call",
    ]);
    const [newest] = (await due()).items;
    await notes.markRead(member, newest?.id ?? "");
    expect((await due()).items.map((item) => item.subject.title)).toEqual(["first call"]);
    // The bell still lists everything, read or not.
    expect((await notes.list(member)).items).toHaveLength(3);
    // Another member's reminders never show.
    expect((await notes.list(admin, { kind: "activity_reminder", unread: true })).items).toEqual(
      [],
    );
    await expect(notes.list(member, { kind: "nonsense" })).rejects.toBeInstanceOf(ValidationError);
  });

  it("can store every kind there is", async () => {
    const { ctx: admin } = await createTestOrganization();
    const member = (await addTestMember(admin, "member")).ctx;
    // A signal's row also needs the signal itself; its own tests cover that.
    const kinds = NOTIFICATION_KINDS.filter((kind) => kind !== "signal");
    for (const kind of kinds)
      await withOrg(admin, (tx) =>
        getNotificationService().notify(tx, admin.orgId, {
          recipients: [member.userId],
          kind,
          subject: {},
          actorUserId: null,
        }),
      );
    const { rows } = await withOrg(admin, (tx) =>
      tx.execute(sql`SELECT kind FROM notifications WHERE organization_id = ${admin.orgId}`),
    );
    expect(rows.map((row) => row.kind).sort()).toEqual([...kinds].sort());
  });
});
