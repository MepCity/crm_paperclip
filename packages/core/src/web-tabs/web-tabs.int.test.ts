import { beforeEach, describe, expect, it } from "vitest";
import { getAccessSnapshot, profileChoices } from "../access";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import type { OrgContext } from "../tenancy";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { createWebTabs, WEB_TAB_LIMITS, type WebTabInput } from "./index";

const tabs = createWebTabs({
  assertManager: async (ctx) => {
    if ((await getAccessSnapshot(ctx)).profileKind !== "administrator") throw new ForbiddenError();
  },
  reservedNames: async () => ["Leads", "Müşteri Adayları"],
  origin: () => "http://127.0.0.1:3000",
  widget: async () => {
    throw new NotFoundError();
  },
});
const input = (patch: Partial<WebTabInput> = {}): WebTabInput => ({
  name: "Site",
  url: "https://site.example.test/",
  widgetId: null,
  parameters: [],
  profileIds: [],
  folder: "root",
  ...patch,
});

describe("web tabs", () => {
  let ctx: OrgContext;
  let member: OrgContext;
  let standard: string;
  let administrator: string;

  beforeEach(async () => {
    ({ ctx } = await createTestOrganization());
    member = (await addAccessTestMember(ctx)).ctx;
    const profiles = await profileChoices(ctx);
    const id = (kind: string) => profiles.find((profile) => profile.kind === kind)?.id as string;
    standard = id("standard");
    administrator = id("administrator");
  });
  const problem = (work: Promise<unknown>, field: string) =>
    expect(work).rejects.toMatchObject({
      constructor: ValidationError,
      fieldErrors: { [field]: expect.anything() },
    });

  it("is made, changed and deleted by whoever sets up modules", async () => {
    const tab = await tabs.create(ctx, input({ profileIds: [standard, administrator] }));
    // Administrators always have it, so their profile is not stored.
    expect(tab).toMatchObject({ name: "Site", profileIds: [standard], revision: 1 });
    const changed = await tabs.update(ctx, tab.id, 1, input({ name: "Site 2", folder: "sales" }));
    expect(changed).toMatchObject({ name: "Site 2", folder: "sales", revision: 2 });
    await expect(tabs.update(ctx, tab.id, 1, input())).rejects.toBeInstanceOf(ConflictError);
    await tabs.remove(ctx, tab.id);
    expect(await tabs.list(ctx)).toEqual([]);
    await expect(tabs.get(ctx, tab.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(tabs.create(member, input())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(tabs.list(member)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("keeps names apart, whatever their case, also from the menu's own", async () => {
    await tabs.create(ctx, input({ name: "İstanbul" }));
    await problem(tabs.create(ctx, input({ name: "istanbul" })), "name");
    await problem(tabs.create(ctx, input({ name: "leads" })), "name");
    await problem(tabs.create(ctx, input({ name: "müşteri adayları" })), "name");
    const other = await tabs.create(ctx, input({ name: "Other" }));
    await problem(tabs.update(ctx, other.id, 1, input({ name: "İSTANBUL" })), "name");
  });

  it("refuses other kinds of addresses, our own pages and repeated parameters", async () => {
    await problem(tabs.create(ctx, input({ url: "javascript:alert(1)" })), "url");
    await problem(tabs.create(ctx, input({ url: "https://a:b@site.test" })), "url");
    await problem(tabs.create(ctx, input({ url: "http://127.0.0.1:3000/crm" })), "url");
    const value = { kind: "merge", value: "user.id" } as const;
    const parameters = [
      { name: "p", value },
      { name: "p", value },
    ];
    await problem(tabs.create(ctx, input({ parameters })), "parameters");
  });

  it("stops at the limit, also for people who create at the same moment", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: WEB_TAB_LIMITS.tabs + 3 }, (_, n) =>
        tabs.create(ctx, input({ name: `Tab ${n}` })),
      ),
    );
    const refused = results.filter((result) => result.status === "rejected");
    expect(refused).toHaveLength(3);
    for (const { reason } of refused) expect(reason).toBeInstanceOf(ConflictError);
    expect(await tabs.list(ctx)).toHaveLength(WEB_TAB_LIMITS.tabs);
  });

  it("opens only for its profiles, each with their own details", async () => {
    const parameters = ["user.id", "user.email", "user.profile", "organization.name"].map(
      (value) => ({ name: value, value: { kind: "merge", value } }) as const,
    ) as WebTabInput["parameters"];
    const hidden = await tabs.create(ctx, input({ name: "Admins", parameters }));
    const shared = await tabs.create(
      ctx,
      input({ name: "All", parameters, profileIds: [standard] }),
    );
    expect((await tabs.links(ctx)).map(({ name }) => name)).toEqual(["Admins", "All"]);
    expect((await tabs.links(member)).map(({ name }) => name)).toEqual(["All"]);
    await expect(tabs.open(member, hidden.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(tabs.bareAddress(member, hidden.id)).rejects.toBeInstanceOf(NotFoundError);
    const { url } = await tabs.open(member, shared.id);
    const query = new URL(url).searchParams;
    expect(query.get("user.id")).toBe(member.userId);
    expect(query.get("user.profile")).toBe("Standard");
    expect(query.get("organization.name")).toBe(ctx.orgName);
    expect(url).not.toContain(ctx.userId);
    expect(await tabs.bareAddress(member, shared.id)).toBe(input().url);
  });

  it("belongs to one organization", async () => {
    const tab = await tabs.create(ctx, input());
    const { ctx: other } = await createTestOrganization();
    expect(await tabs.list(other)).toEqual([]);
    await expect(tabs.open(other, tab.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(tabs.remove(other, tab.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await tabs.create(other, input())).name).toBe("Site");
  });
});
