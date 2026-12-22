import { describe, expect, it } from "vitest";
import { ValidationError } from "../errors";
import { withOrg } from "../tenancy";
import { addTestMember, createTestOrganization } from "../testing";
import { getNotificationService } from "./index";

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
});
