import { removeMember, userNameMap } from "@crm/core";
import { addTestMember, createTestOrganization } from "@crm/core/testing";
import { describe, expect, it } from "vitest";
import { withUserNames } from "./records";

describe("showing people by name", () => {
  it("keeps the name of a member who has been removed", async () => {
    const { ctx } = await createTestOrganization();
    const leaver = await addTestMember(ctx, "member");
    const before = await userNameMap(ctx);
    const name = before.get(leaver.ctx.userId);
    expect(name).toBeTruthy();
    await removeMember(ctx, { userId: leaver.ctx.userId });
    expect((await userNameMap(ctx)).get(leaver.ctx.userId)).toBe(name);
  });

  it("names the actor and user fields of a history event", () => {
    const event = withUserNames(
      {
        actor: { id: "u1", name: "u1" },
        changes: [
          { dataType: "ownerlookup", old: "u1", new: "u2", oldDisplay: "u1", newDisplay: "u2" },
          // The members of a service are a list of people.
          { dataType: "ownerlookup", old: null, new: ["u1", "u2"], oldDisplay: null },
        ],
      } as never,
      new Map([
        ["u1", "Ada"],
        ["u2", "Grace"],
      ]),
    );
    expect(event.actor.name).toBe("Ada");
    expect(event.changes[0]).toMatchObject({ oldDisplay: "Ada", newDisplay: "Grace" });
    expect(event.changes[1]).toMatchObject({ oldDisplay: null, newDisplay: "Ada, Grace" });
  });
});
