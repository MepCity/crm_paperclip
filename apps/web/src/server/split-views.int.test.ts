import type { OrgContext } from "@crm/core";
import {
  cloneProfile,
  getProfile,
  listProfiles,
  putFieldPermissions,
  updateProfile,
} from "@crm/core/access";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@crm/core/errors";
import { MAX_SPLIT_VIEWS, type SplitView, type SplitViewInput } from "@crm/core/split-views";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it } from "vitest";
import {
  createSplitView,
  listSplitViews,
  removeSplitView,
  setDefaultSplitView,
  updateSplitView,
} from "./split-views";

const EVERYONE = { access: "everyone", userIds: [], roleIds: [] } as const;
const ONLY_ME = { access: "only_me", userIds: [], roleIds: [] } as const;

describe("split views", () => {
  let org: Awaited<ReturnType<typeof createTestOrganization>>;
  let member: OrgContext;
  /** Leads without email and lead source. */
  let limited: OrgContext;
  /** May not manage views. */
  let reader: OrgContext;
  /** No leads at all. */
  let closed: OrgContext;

  beforeAll(async () => {
    org = await createTestOrganization();
    const standard = (await listProfiles(org.ctx)).find((profile) => profile.kind === "standard");
    if (!standard) throw new Error("Seeded profile missing");
    const { permissions } = await getProfile(org.ctx, standard.id);
    const clone = (name: string) => cloneProfile(org.ctx, { sourceProfileId: standard.id, name });
    const hidden = await clone("Hidden fields");
    await putFieldPermissions(org.ctx, {
      profileId: hidden.id,
      module: "Leads",
      fields: [
        { field: "Email", access: "hidden" },
        { field: "Lead_Source", access: "hidden" },
      ],
    });
    const noViews = await clone("No views");
    await updateProfile(org.ctx, {
      profileId: noViews.id,
      permissions: { ...permissions, tools: { ...permissions.tools, manageViews: false } },
    });
    const none = await clone("No leads");
    const leads = permissions.modules.Leads;
    if (!leads) throw new Error("Leads permissions missing");
    await updateProfile(org.ctx, {
      profileId: none.id,
      permissions: {
        ...permissions,
        modules: {
          ...permissions.modules,
          Leads: { ...leads, view: false, create: false, edit: false, delete: false },
        },
      },
    });
    member = (await addAccessTestMember(org.ctx, {})).ctx;
    limited = (await addAccessTestMember(org.ctx, { profile: hidden.id })).ctx;
    reader = (await addAccessTestMember(org.ctx, { profile: noViews.id })).ctx;
    closed = (await addAccessTestMember(org.ctx, { profile: none.id })).ctx;
  });

  const input = (change: Partial<SplitViewInput> = {}): SplitViewInput => ({
    module: "Leads",
    name: "By source",
    sharing: ONLY_ME,
    basis: "field",
    field: "Lead_Source",
    perPart: 20,
    parts: [
      { value: "Advertisement", columns: ["Last_Name", "Email"] },
      { value: null, columns: ["Last_Name"] },
    ],
    ...change,
  });
  const email = { field: "Email", comparator: "is_empty", value: null } as const;
  const company = { field: "Company", comparator: "is_not_empty", value: null } as const;
  const byCriteria = (): Partial<SplitViewInput> => ({
    basis: "criteria",
    field: null,
    parts: [
      { name: "No email", criteria: email, columns: ["Last_Name", "Email"] },
      { name: "Company", criteria: company, columns: ["Company", "Email"] },
    ],
  });
  const seen = async (ctx: OrgContext, { id }: SplitView) =>
    (await listSplitViews(ctx, "Leads")).views.find((view) => view.id === id);
  const save = (ctx: OrgContext, view: SplitView, change: Partial<SplitView> = {}) => {
    const { module, name, sharing, basis, field, perPart, parts, revision } = {
      ...view,
      ...change,
    };
    const body = { module, name, sharing, basis, field, perPart, parts, revision };
    return updateSplitView(ctx, view.id, body);
  };
  const made = async (ctx: OrgContext, change: Partial<SplitViewInput> = {}) => {
    const view = await createSplitView(ctx, input(change));
    return { ...view, clean: () => removeSplitView(org.ctx, view.id) };
  };

  it("keeps a private view for its owner and administrators", async () => {
    const view = await made(member);
    expect(await seen(member, view)).toMatchObject({ ...input(), editable: true, revision: 1 });
    expect(await seen(reader, view)).toBeUndefined();
    expect(await seen(org.ctx, view)).toMatchObject({ editable: true });
    await expect(save(reader, view)).rejects.toBeInstanceOf(NotFoundError);
    await expect(removeSplitView(reader, view.id)).rejects.toBeInstanceOf(NotFoundError);
    const shared = await save(member, view, { sharing: EVERYONE, name: "Shared" });
    expect(shared.revision).toBe(2);
    expect(await seen(reader, view)).toMatchObject({
      name: "Shared",
      editable: false,
      deletable: false,
    });
    await expect(save(reader, shared)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(removeSplitView(limited, view.id)).rejects.toBeInstanceOf(ForbiddenError);
    // Somebody saw the first one only.
    await expect(save(member, view)).rejects.toBeInstanceOf(ConflictError);
    const foreign = await createTestOrganization();
    expect(await seen(foreign.ctx, view)).toBeUndefined();
    await expect(removeSplitView(foreign.ctx, view.id)).rejects.toBeInstanceOf(NotFoundError);
    await view.clean();
    expect(await seen(member, view)).toBeUndefined();
  });

  it("needs the right to manage views and the module", async () => {
    await expect(createSplitView(reader, input())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createSplitView(closed, input())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listSplitViews(closed, "Leads")).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("does not name to a reader what is hidden from them", async () => {
    const byField = await made(org.ctx, { sharing: EVERYONE });
    const criteria = await made(org.ctx, { sharing: EVERYONE, ...byCriteria() });
    expect(await seen(limited, byField)).toMatchObject({
      field: null,
      parts: [
        { columns: [], concealed: true },
        { columns: [], concealed: true },
      ],
    });
    const abridged = await seen(limited, criteria);
    expect(abridged?.parts).toEqual([
      { columns: [], concealed: true },
      { name: "Company", criteria: company, columns: ["Company"] },
    ]);
    expect(JSON.stringify(await listSplitViews(limited, "Leads"))).not.toMatch(/mail|Lead_Source/);
    await expect(createSplitView(limited, input())).rejects.toBeInstanceOf(ValidationError);
    await byField.clean();
    await criteria.clean();
  });

  it("lets nobody save a division they cannot read, but lets its owner delete it", async () => {
    const view = await made(limited, {
      field: "Lead_Status",
      parts: [
        { value: "Contacted", columns: ["Last_Name"] },
        { value: "Lost Lead", columns: ["Last_Name"] },
      ],
    });
    const changed = await save(org.ctx, view, input());
    expect(await seen(limited, changed)).toMatchObject({ editable: false, deletable: true });
    await expect(save(limited, changed)).rejects.toBeInstanceOf(ForbiddenError);
    await removeSplitView(limited, view.id);
  });

  it("refuses incomplete, oversized and unknown divisions", async () => {
    const part = { value: "Advertisement", columns: ["Last_Name"] };
    const many = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        name: `Part ${index}`,
        criteria: company,
        columns: ["Company"],
      }));
    for (const wrong of [
      { name: " " },
      { parts: [part] },
      { parts: [part, part] },
      { parts: [part, { value: "Nothing", columns: ["Last_Name"] }] },
      { parts: [part, { value: null, columns: ["Nothing"] }] },
      { parts: [part, { value: null, columns: [] }] },
      { field: "Company" },
      { perPart: 15 },
      { sharing: { access: "selected", userIds: ["nobody"], roleIds: [] } },
      { basis: "criteria", field: null, parts: many(11) },
      {
        ...byCriteria(),
        parts: [
          ...many(1),
          {
            name: "Long",
            criteria: { groupOperator: "or", group: Array.from({ length: 11 }, () => company) },
            columns: ["Company"],
          },
        ],
      },
    ])
      await expect(
        createSplitView(org.ctx, input(wrong as Partial<SplitViewInput>)),
        JSON.stringify(wrong),
      ).rejects.toBeInstanceOf(ValidationError);
    const full = await made(org.ctx, { basis: "criteria", field: null, parts: many(10) });
    await full.clean();
  });

  it("divides by users of the organization", async () => {
    const parts = [org.ctx.userId, member.userId].map((value) => ({
      value,
      columns: ["Last_Name"],
    }));
    const view = await made(org.ctx, { field: "Created_By", parts });
    await view.clean();
    await expect(
      made(org.ctx, { field: "Owner", parts: [...parts, { value: "x", columns: ["Company"] }] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("remembers the default of each person and stops at the limit", async () => {
    const view = await made(org.ctx, { sharing: EVERYONE });
    const secret = await made(org.ctx);
    await setDefaultSplitView(reader, { module: "Leads", viewId: view.id });
    expect((await listSplitViews(reader, "Leads")).defaultId).toBe(view.id);
    expect((await listSplitViews(org.ctx, "Leads")).defaultId).toBeNull();
    await expect(
      setDefaultSplitView(reader, { module: "Leads", viewId: secret.id }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      setDefaultSplitView(reader, { module: "Contacts", viewId: view.id }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await setDefaultSplitView(reader, { module: "Leads", viewId: null });
    expect((await listSplitViews(reader, "Leads")).defaultId).toBeNull();
    await setDefaultSplitView(reader, { module: "Leads", viewId: view.id });
    await view.clean();
    expect((await listSplitViews(reader, "Leads")).defaultId).toBeNull();

    const more = await Promise.allSettled(
      Array.from({ length: MAX_SPLIT_VIEWS + 2 }, () => createSplitView(org.ctx, input())),
    );
    expect((await listSplitViews(org.ctx, "Leads")).views).toHaveLength(MAX_SPLIT_VIEWS);
    expect(more.filter((result) => result.status === "rejected")).toHaveLength(3);
  });
});
