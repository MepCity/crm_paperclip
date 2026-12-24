import { beforeEach, describe, expect, it } from "vitest";
import { createGroup, getAccessSnapshot, listMemberRoles } from "../access";
import { type AudienceSubject, audienceChoices } from "../audience";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { OrgContext } from "../tenancy";
import { addAccessTestMember, createTestOrganization } from "../testing";
import {
  CLASSIC_COMPONENTS,
  createHomePages,
  HOME_ACTIVITIES,
  HOME_LIMITS,
  type HomeComponent,
  type HomePageInput,
  MANAGER_COMPONENTS,
  OWN_COMPONENTS,
} from "./index";

const home = createHomePages({
  assertManager: async (ctx) => {
    if ((await getAccessSnapshot(ctx)).profileKind !== "administrator") throw new ForbiddenError();
  },
});
const text = (id: string): HomeComponent => ({
  id,
  kind: "text",
  title: "",
  html: `<b>${id}</b>`,
  width: 6,
  height: 2,
});
const input = (subjects: AudienceSubject[], patch: Partial<HomePageInput> = {}): HomePageInput => ({
  name: "Sales",
  description: "",
  components: [text("a")],
  subjects,
  ...patch,
});
const ids = (list: { pages: readonly { id: string }[] }) => list.pages.map(({ id }) => id);

describe("home pages", () => {
  let ctx: OrgContext;
  let member: OrgContext;
  let me: AudienceSubject;

  beforeEach(async () => {
    ({ ctx } = await createTestOrganization());
    member = (await addAccessTestMember(ctx)).ctx;
    me = { kind: "user", id: member.userId };
  });

  it("changes nothing for anybody until somebody builds or chooses a page", async () => {
    const before = await home.personal(member);
    expect(before).toMatchObject({ current: { id: "own" }, revision: 0 });
    expect(ids(before)).toEqual(["classic", "own"]);
    // The head of the organization has roles below and begins with the page for managers.
    const head = await home.personal(ctx);
    expect(head).toMatchObject({ current: { id: "manager" } });
    expect(ids(head)).toEqual(["classic", "own", "manager"]);
  });

  it("opens a page for whoever it was given to, and for nobody else", async () => {
    const page = await home.create(ctx, input([me]));
    expect(await home.personal(member)).toMatchObject({
      current: { id: page.id, components: [text("a")] },
    });
    expect((await home.personal(ctx)).current.id).toBe("manager");
    // The setup introduction is off.
    await expect(home.choose(ctx, "start")).rejects.toBeInstanceOf(NotFoundError);
    await expect(home.choose(ctx, page.id)).rejects.toBeInstanceOf(NotFoundError);

    await home.choose(member, "classic");
    expect((await home.personal(member)).current).toEqual({
      id: "classic",
      components: CLASSIC_COMPONENTS,
    });
    await home.choose(member, page.id);
    await home.setEnabled(ctx, page.id, false);
    expect(await home.personal(member)).toMatchObject({ current: { id: "own" } });
    expect(ids(await home.personal(member))).not.toContain(page.id);
    await expect(home.choose(member, page.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("reaches people through their role, profile and group", async () => {
    const role = (await listMemberRoles(ctx)).find(({ userId }) => userId === member.userId);
    const { profileId } = await getAccessSnapshot(member);
    const group = await createGroup(ctx, {
      name: "Team",
      members: [{ kind: "role", id: role?.roleId as string }],
    });
    // A context remembers which rights it was made with; the next request has a new one.
    const { accessVersion: _before, ...later } = member;
    for (const subject of [
      { kind: "role", id: role?.roleId as string },
      { kind: "profile", id: profileId },
      { kind: "group", id: group.id },
    ] as const) {
      const page = await home.create(ctx, input([subject]));
      expect((await home.personal(later)).current.id, subject.kind).toBe(page.id);
      await home.remove(ctx, page.id);
    }
    expect((await home.personal(member)).current.id).toBe("own");
  });

  it("lets only administrators build pages for others, and only from known people", async () => {
    await expect(home.create(member, input([me]))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(home.list(member)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(home.setEnabled(member, "manager", false)).rejects.toBeInstanceOf(ForbiddenError);
    const unsafe = { ...text("a"), html: "<b>a</b><script>1</script>" };
    const shown = await home.create(
      ctx,
      input([me], { name: "Text", components: [unsafe as never] }),
    );
    expect(shown.components).toEqual([text("a")]);
    await expect(home.create(ctx, input([]))).rejects.toBeInstanceOf(ValidationError);
    const stranger = (await createTestOrganization()).ctx;
    await expect(
      home.create(ctx, input([{ kind: "user", id: stranger.userId }])),
    ).rejects.toBeInstanceOf(ValidationError);
    const page = await home.create(ctx, input([me]));
    await expect(home.get(stranger, page.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(home.remove(stranger, page.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await audienceChoices(stranger)).user).toHaveLength(1);
  });

  it("keeps names apart and notices a change somebody else made", async () => {
    const page = await home.create(ctx, input([me], { name: "İzmir" }));
    await expect(home.create(ctx, input([me], { name: "izmir" }))).rejects.toMatchObject({
      fieldErrors: { name: expect.anything() },
    });
    await home.update(ctx, page.id, 1, input([me], { components: [text("b"), text("a")] }));
    expect((await home.get(ctx, page.id)).components.map(({ id }) => id)).toEqual(["b", "a"]);
    await expect(home.update(ctx, page.id, 1, input([me]))).rejects.toBeInstanceOf(ConflictError);
  });

  it("holds the limits of components and of pages for one role, also at the same moment", async () => {
    const many = Array.from({ length: HOME_LIMITS.components + 1 }, (_, index) =>
      text(`t${index}`),
    );
    await expect(home.create(ctx, input([me], { components: many }))).rejects.toBeInstanceOf(
      ValidationError,
    );
    const role: AudienceSubject = {
      kind: "role",
      id: (await getAccessSnapshot(member)).roleId as string,
    };
    const results = await Promise.allSettled(
      Array.from({ length: HOME_LIMITS.perRole + 1 }, (_, index) =>
        home.create(ctx, input([role], { name: `Page ${index}` })),
      ),
    );
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      HOME_LIMITS.perRole,
    );
    // Switched-off pages count too; the page itself does not count against its own change.
    const [, page] = await home.list(ctx);
    await home.setEnabled(ctx, page?.id as string, false);
    await expect(home.create(ctx, input([role], { name: "More" }))).rejects.toMatchObject({
      fieldErrors: { subjects: expect.anything() },
    });
    await home.update(ctx, page?.id as string, 2, input([role], { name: "Renamed" }));
  });

  it("changes the ready-made page of managers in place", async () => {
    const [manager] = await home.list(ctx);
    expect(manager).toMatchObject({ id: "manager", enabled: true, updatedAt: null, revision: 0 });
    await home.choose(ctx, "manager");
    expect((await home.personal(ctx)).current.components).toEqual(MANAGER_COMPONENTS);
    await home.update(ctx, "manager", 0, { components: [text("m")] });
    await expect(
      home.update(ctx, "manager", 0, { components: [text("n")] }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect((await home.personal(ctx)).current.components).toEqual([text("m")]);
    await expect(home.choose(member, "manager")).rejects.toBeInstanceOf(NotFoundError);
    await expect(home.remove(ctx, "manager")).rejects.toBeInstanceOf(NotFoundError);
    await home.setEnabled(ctx, "manager", false);
    expect((await home.personal(ctx)).current.id).toBe("own");
    expect(await home.list(ctx)).toHaveLength(1);
  });

  it("gives everybody a page of their own to arrange", async () => {
    await home.choose(member, "own");
    const { current, revision } = await home.personal(member);
    expect(current.components).toEqual(OWN_COMPONENTS);
    await home.saveOwn(member, revision, [text("mine")]);
    expect((await home.personal(member)).current).toEqual({
      id: "own",
      components: [text("mine")],
    });
    await expect(home.saveOwn(member, revision, [])).rejects.toBeInstanceOf(ConflictError);
    await home.addToOwn(member, text("more"));
    expect((await home.personal(member)).current.components).toEqual([text("mine"), text("more")]);
    // Whoever had not opened their own page sees it from now on.
    await home.choose(member, "classic");
    await home.addToOwn(member, text("last"));
    expect((await home.personal(member)).current).toMatchObject({ id: "own" });
    await home.choose(ctx, "own");
    expect((await home.personal(ctx)).current.components).toEqual(OWN_COMPONENTS);
    await home.saveOwn(member, revision + 3, null);
    expect((await home.personal(member)).current.components).toEqual(OWN_COMPONENTS);
    await expect(
      home.saveOwn(member, revision + 4, [{ ...text("x"), width: 40 }]),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("remembers the order of the classic page and the list of activities for one person", async () => {
    await home.choose(member, "classic");
    const ids = CLASSIC_COMPONENTS.map(({ id }) => id).reverse();
    await home.orderClassic(member, ids);
    const left = {
      period: "next-week",
      hideOverdue: true,
      overdueLast: false,
      allDayFirst: true,
      columns: { tasks: ["Status"] },
    };
    await home.rememberActivities(member, left);
    const seen = await home.personal(member);
    expect(seen.current.components.map(({ id }) => id)).toEqual(ids);
    expect(seen.activities).toEqual(left);
    expect((await home.personal(ctx)).activities).toEqual(HOME_ACTIVITIES);
    await expect(home.orderClassic(member, ids.slice(1))).rejects.toBeInstanceOf(ConflictError);
    await expect(home.orderClassic(member, ids.fill("activities"))).rejects.toBeInstanceOf(
      ConflictError,
    );
    const list = { columns: ["Subject", "Due_Date"], perPage: 20, view: "my-tasks" } as const;
    await home.rememberList(member, "classic", "openTasks", { clip: true });
    // The own page has a list of the same name, which keeps its own choice.
    await home.rememberList(member, "own", "openTasks", { widths: { Subject: 120 } });
    await home.rememberList(member, "classic", "openTasks", list);
    expect((await home.personal(member)).lists).toEqual({ openTasks: list });
    expect((await home.personal(ctx)).lists).toEqual({});
    await expect(home.rememberList(member, "classic", "gone", list)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    for (const wrong of [{ perPage: 11 }, { view: "all-tasks" }, { widths: { Subject: 5 } }])
      await expect(home.rememberList(member, "classic", "openTasks", wrong)).rejects.toBeInstanceOf(
        ValidationError,
      );
    await expect(home.rememberActivities(member, { period: "ever" })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });
});
