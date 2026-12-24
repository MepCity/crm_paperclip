import { beforeEach, describe, expect, it } from "vitest";
import { getAccessSnapshot } from "../access";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { OrgContext } from "../tenancy";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { createTeamspaces, TEAMSPACE_LIMITS, type TeamspaceInput } from "./index";

const teamspaces = createTeamspaces({
  isManager: async (ctx) => (await getAccessSnapshot(ctx)).profileKind === "administrator",
});

describe("teamspaces", () => {
  let ctx: OrgContext;
  let member: OrgContext;
  let other: OrgContext;

  beforeEach(async () => {
    ({ ctx } = await createTestOrganization());
    member = (await addAccessTestMember(ctx)).ctx;
    other = (await addAccessTestMember(ctx)).ctx;
  });
  const input = (patch: Partial<TeamspaceInput> = {}): TeamspaceInput => ({
    name: "Field team",
    description: "",
    icon: "",
    items: [
      { kind: "link", id: "deals" },
      { kind: "folder", id: "f1", name: "People", links: ["leads", "contacts"] },
    ],
    known: [],
    adminUserId: ctx.userId,
    everyone: true,
    subjects: [],
    ...patch,
  });
  const ids = async (who: OrgContext) => (await teamspaces.mine(who)).spaces.map(({ id }) => id);

  it("leaves the menu alone until somebody changes it", async () => {
    expect(await teamspaces.mine(member)).toEqual({
      spaces: [{ id: "default", name: "", icon: "", items: null, known: [], canEdit: false }],
      current: "default",
    });
  });

  it("takes the entry that introduces Projects out of one person's menu", async () => {
    await teamspaces.hideProjects(member);
    await teamspaces.hideProjects(member);
    expect(await teamspaces.mine(member)).toMatchObject({
      projectsHidden: true,
      current: "default",
    });
    expect(await teamspaces.mine(other)).not.toHaveProperty("projectsHidden");
  });

  it("is open to its people only, who switch to it for themselves", async () => {
    const space = await teamspaces.create(
      ctx,
      input({ everyone: false, subjects: [{ kind: "user", id: member.userId }] }),
    );
    expect(await ids(member)).toEqual(["default", space.id]);
    // The administrator of a space is not among its people by that alone.
    expect(await ids(ctx)).toEqual(["default"]);
    await expect(teamspaces.choose(other, space.id)).rejects.toBeInstanceOf(NotFoundError);
    await teamspaces.choose(member, space.id);
    expect((await teamspaces.mine(member)).current).toBe(space.id);
    expect((await teamspaces.mine(other)).current).toBe("default");
    await teamspaces.remove(ctx, space.id);
    expect((await teamspaces.mine(member)).current).toBe("default");
  });

  it("is changed by managers, and by its own administrator", async () => {
    await expect(teamspaces.create(member, input())).rejects.toBeInstanceOf(ForbiddenError);
    const own = await teamspaces.create(ctx, input({ adminUserId: member.userId }));
    const foreign = await teamspaces.create(ctx, input({ name: "Other" }));
    expect((await teamspaces.list(member)).spaces.map(({ id }) => id)).toEqual([own.id]);
    expect((await teamspaces.list(ctx)).spaces).toHaveLength(3);
    const changed = input({ name: "Mine", adminUserId: member.userId });
    expect((await teamspaces.update(member, own.id, 1, changed)).name).toBe("Mine");
    await expect(teamspaces.update(member, own.id, 1, changed)).rejects.toBeInstanceOf(
      ConflictError,
    );
    for (const id of [foreign.id, "default"])
      await expect(teamspaces.update(member, id, 0, changed)).rejects.toBeInstanceOf(NotFoundError);
    await expect(teamspaces.remove(member, foreign.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(teamspaces.reorder(member, [foreign.id, own.id])).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const stranger = (await createTestOrganization()).ctx;
    await expect(teamspaces.get(stranger, own.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("changes the ready-made space in place, which stays open to everybody", async () => {
    const changed = await teamspaces.update(
      ctx,
      "default",
      0,
      input({
        name: "",
        items: [{ kind: "folder", id: "sales", name: "", links: ["leads"] }],
        known: ["leads", "deals"],
        everyone: false,
        subjects: [{ kind: "user", id: member.userId }],
      }),
    );
    expect(changed).toMatchObject({ id: "default", everyone: true, subjects: [], revision: 1 });
    expect((await teamspaces.mine(other)).spaces[0]?.known).toEqual(["leads", "deals"]);
    // What was known stays known, also when the next person cannot see all of it.
    const again = input({ name: "Menu", items: [], known: ["tasks"] });
    expect((await teamspaces.update(ctx, "default", 1, again)).known).toEqual([
      "leads",
      "deals",
      "tasks",
    ]);
    await expect(teamspaces.update(ctx, "default", 0, again)).rejects.toBeInstanceOf(ConflictError);
    await expect(teamspaces.remove(ctx, "default")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("refuses repeated names and modules, nameless folders and nobody", async () => {
    const bad = async (patch: Partial<TeamspaceInput>, field: string) =>
      expect(teamspaces.create(ctx, input(patch))).rejects.toMatchObject({
        constructor: ValidationError,
        fieldErrors: { [field]: expect.anything() },
      });
    await teamspaces.create(ctx, input({ name: "İzmir" }));
    await bad({ name: "izmir" }, "name");
    await bad({ name: " " }, "name");
    await bad(
      { items: [...input().items, { kind: "folder", id: "f2", name: "X", links: ["deals"] }] },
      "items",
    );
    await bad({ items: [{ kind: "folder", id: "f2", name: "", links: [] }] }, "items.0");
    await bad({ everyone: false }, "subjects");
    await bad({ adminUserId: "nobody" }, "adminUserId");
  });

  it("keeps the chosen order and the limit, also for two at the same moment", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: TEAMSPACE_LIMITS.teamspaces }, (_, index) =>
        teamspaces.create(ctx, input({ name: `Space ${index}` })),
      ),
    );
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      TEAMSPACE_LIMITS.teamspaces - 1,
    );
    const [, ...made] = await ids(member);
    const order = [...made].reverse();
    await teamspaces.reorder(ctx, order);
    expect(await ids(member)).toEqual(["default", ...order]);
    await expect(teamspaces.reorder(ctx, order.slice(1))).rejects.toBeInstanceOf(ConflictError);
  });
});
