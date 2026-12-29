import { listAudit } from "@crm/core/audit-log";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { addTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { getCustomizationCoordinator } from "@/lib/customization";
import { getRecordService } from "@/lib/records";
import { type Operation, operationPath, operations } from "./operations";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing test value");
  return value;
}

const routes = [
  [operations.createField, () => import("@/app/crm/v2.2/settings/fields/route")],
  [operations.patchField, () => import("@/app/crm/v2.2/settings/fields/route")],
  [operations.retireField, () => import("@/app/crm/v2.2/settings/fields/route")],
  [operations.patchModule, () => import("@/app/crm/v2.2/settings/modules/[module]/route")],
  [operations.patchLayout, () => import("@/app/crm/v2.1/settings/layouts/route")],
  [operations.patchConversion, () => import("@/app/crm/v2.2/settings/conversion_mapping/route")],
  [operations.createValidationRule, () => import("@/app/crm/v2.2/settings/validation_rules/route")],
  [operations.patchValidationRule, () => import("@/app/crm/v2.2/settings/validation_rules/route")],
  [operations.deleteValidationRule, () => import("@/app/crm/v2.2/settings/validation_rules/route")],
] as const;
const viewRoutes = [
  [operations.module, () => import("@/app/crm/v2.2/settings/modules/[module]/route")],
  [operations.validationRules, () => import("@/app/crm/v2.2/settings/validation_rules/route")],
  [operations.views, () => import("@/app/crm/v9/settings/custom_views/route")],
  [operations.view, () => import("@/app/crm/v9/settings/custom_views/[viewId]/route")],
  [operations.createView, () => import("@/app/crm/v9/settings/custom_views/route")],
  [operations.updateView, () => import("@/app/crm/v9/settings/custom_views/[viewId]/route")],
  [operations.deleteView, () => import("@/app/crm/v9/settings/custom_views/[viewId]/route")],
  [operations.viewState, () => import("@/app/crm/v9/settings/custom_views/[viewId]/state/route")],
  [operations.viewLock, () => import("@/app/crm/v9/settings/custom_views/[viewId]/lock/route")],
  [operations.viewStates, () => import("@/app/crm/v9/settings/custom_views/state/route")],
  [
    operations.viewShareSubjects,
    () => import("@/app/crm/v9/settings/custom_views/share_subjects/route"),
  ],
] as const;
const field = {
  apiName: "Contract_Note",
  label: "Contract note",
  dataType: "text",
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: true,
  views: { view: true, create: true, edit: true, quickCreate: true },
};
const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
type Organization = Awaited<ReturnType<typeof createTestOrganization>>;
let a: Organization;
let b: Organization;
let member: Awaited<ReturnType<typeof addTestMember>>;
async function call(
  op: Operation,
  body: unknown,
  options: {
    headers?: Headers;
    org?: string;
    viewId?: string;
    origin?: string;
    module?: string;
    raw?: string;
  } = {},
) {
  const entry = required([...routes, ...viewRoutes].find(([candidate]) => candidate === op));
  const route = await entry[1]();
  const params = { module: options.module ?? "Leads", viewId: options.viewId ?? "shared-http" };
  const url = new URL(operationPath(op, params), origin);
  url.searchParams.set("module", params.module);
  const headers = new Headers(options.headers ?? a.admin.headers);
  headers.set("X-CRM-ORG", options.org ?? a.org.slug);
  headers.set("Origin", options.origin ?? origin);
  headers.set("Content-Type", "application/json");
  const handler = (
    route as unknown as Record<
      string,
      (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>
    >
  )[op.method];
  if (!handler) throw new Error("Missing route method");
  return handler(
    new Request(url, {
      method: op.method,
      headers,
      ...(op.method === "GET" ? {} : { body: options.raw ?? JSON.stringify(body) }),
    }),
    {
      params: Promise.resolve(
        Object.fromEntries(Object.entries(params).filter(([key]) => op.path.includes(`{${key}}`))),
      ),
    },
  );
}
async function revision() {
  return (await getRecordService(a.ctx).getModuleProjection("Leads")).revision;
}
async function command(op: Operation, value: unknown, options = {}) {
  return call(op, { expectedRevision: await revision(), command: value }, options);
}

describe("customization HTTP authorization and publication", () => {
  beforeAll(async () => {
    a = await createTestOrganization();
    b = await createTestOrganization();
    member = await addTestMember(a.ctx, "member");
  });

  it.each(routes)(
    "%s rejects members, foreign organizations and unauthenticated callers",
    async (op) => {
      const before = await revision();
      const denied = await call(op, {}, { headers: member.headers, raw: "invalid json" });
      expect(denied.status).toBe(403);
      expect(["NO_PERMISSION", "permission_denied"]).toContain((await denied.json()).code);
      const foreign = await call(op, {}, { headers: b.admin.headers });
      expect(foreign.status).toBe(404);
      expect(await foreign.json()).toMatchObject({ code: "not_found" });
      const missing = await call(op, {}, { headers: new Headers() });
      expect(missing.status).toBe(401);
      const crossOrigin = await call(op, {}, { origin: "http://foreign.test" });
      expect(crossOrigin.status).toBe(403);
      expect(await revision()).toBe(before);
      expect(fixtureCustomizationPort().auditEntries(a.org.id, "Leads")).toEqual([]);
    },
  );

  it("publishes admin commands through all existing routes, preserving identity and one revision", async () => {
    const token = await revision();
    const other = await getRecordService(b.ctx).getModuleProjection("Leads");
    const created = await command(operations.createField, { type: "field.create", field });
    expect(created.status).toBe(200);
    expect(await created.json()).toEqual({ revision: await revision() });
    const metadata = await getRecordService(a.ctx).getModuleProjection("Leads");
    const id = required(metadata.fields.find((value) => value.apiName === field.apiName)).id;
    expect(metadata.revision).not.toBe(token);
    expect(await getRecordService(b.ctx).getModuleProjection("Leads")).toEqual(other);
    expect(
      (
        await command(operations.patchField, {
          type: "field.patch",
          fieldId: id,
          properties: { label: "Renamed note" },
        })
      ).status,
    ).toBe(200);
    const layout = structuredClone(
      required(getCustomizationCoordinator()).read(a.org.id, "Leads").layouts[0],
    );
    expect(
      (
        await command(operations.patchLayout, {
          type: "layout.patch",
          layout: { ...layout, label: "Main" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await command(operations.patchModule, {
          type: "module.patch",
          properties: { pluralLabel: "Prospects" },
        })
      ).status,
    ).toBe(200);
    expect(
      (await command(operations.retireField, { type: "field.retire", fieldId: id })).status,
    ).toBe(200);
    expect(
      (await command(operations.patchField, { type: "field.restore", fieldId: id })).status,
    ).toBe(200);
    const beforeInvalid = await revision();
    const stale = await call(operations.patchModule, {
      expectedRevision: token,
      command: { type: "module.patch", properties: { pluralLabel: "Stale" } },
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({
      code: "SCHEMA_REVISION_MISMATCH",
      details: { revision: beforeInvalid },
    });
    const invalid = await call(operations.patchModule, {
      expectedRevision: beforeInvalid,
      orgId: b.org.id,
      command: { type: "module.patch", properties: { pluralLabel: "Foreign" } },
    });
    expect(invalid.status).toBe(400);
    expect(await revision()).toBe(beforeInvalid);
    expect(fixtureCustomizationPort().auditEntries(a.org.id, "Leads")).toHaveLength(6);
  });

  it("writes one layout revision with one audit entry for each field, and rejects failed batches", async () => {
    const snapshot = () => required(getCustomizationCoordinator()).read(a.org.id, "Leads");
    const before = snapshot();
    const layout = structuredClone(required(before.layouts[0]));
    const section = required(
      layout.sections.find(({ columns }) =>
        columns.some((column) => column.includes("field:City")),
      ),
    );
    const columns = section.columns.map((column, index) =>
      index === 0 ? [...column, "draft:inspection"] : column,
    );
    const draft = {
      type: "layout.save",
      layout: {
        ...layout,
        sections: layout.sections.map((item) =>
          item.id === section.id
            ? { ...item, columns, fields: [...item.fields, "draft:inspection"] }
            : item,
        ),
      },
      create: [
        {
          tempId: "draft:inspection",
          field: { ...field, apiName: "Inspection_Note", label: "Inspection note" },
        },
      ],
      patch: [{ fieldId: "field:City", properties: { label: "Inspection city" } }],
      retire: [],
    };
    const token = await revision();
    const auditBefore = fixtureCustomizationPort().auditEntries(a.org.id, "Leads").length;
    const refused = await call(operations.patchLayout, {
      expectedRevision: token,
      command: {
        ...draft,
        create: [{ ...draft.create[0], field: { ...field, label: "" } }],
      },
    });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({
      details: { fields: { "draft:inspection": [expect.any(String)] } },
    });
    expect(snapshot()).toEqual(before);
    expect(fixtureCustomizationPort().auditEntries(a.org.id, "Leads")).toHaveLength(auditBefore);

    const response = await call(operations.patchLayout, {
      expectedRevision: token,
      command: draft,
    });
    expect(response.status).toBe(200);
    const result = await response.json();
    const id = result.savedLayout.created["draft:inspection"];
    expect(snapshot().revision).toBe(before.revision + 1);
    expect(snapshot().fields).toContainEqual(
      expect.objectContaining({ id, label: "Inspection note" }),
    );
    expect(fixtureCustomizationPort().auditEntries(a.org.id, "Leads").slice(auditBefore)).toEqual([
      expect.objectContaining({ operation: "layout.save", revision: before.revision + 1 }),
      expect.objectContaining({
        operation: "field.create",
        targetIds: [id],
        revision: before.revision + 1,
      }),
      expect.objectContaining({
        operation: "field.patch",
        targetIds: ["field:City"],
        revision: before.revision + 1,
      }),
    ]);
    const { entries } = await listAudit(a.ctx, { entity: "setting:modules_fields" });
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: "created", targetId: id, targetName: "Inspection note" }),
        expect.objectContaining({
          action: "updated",
          targetId: "field:City",
          targetName: "Inspection city",
        }),
      ]),
    );
  });

  it("exposes what the role may customize", async () => {
    const { GET } = await import("@/app/crm/v2.2/settings/modules/[module]/route");
    const read = async (headers: Headers) => {
      const scoped = new Headers(headers);
      scoped.set("X-CRM-ORG", a.org.slug);
      const response = await GET(
        new Request(`${origin}/crm/v2.2/settings/modules/Leads`, { headers: scoped }),
        { params: Promise.resolve({ module: "Leads" }) },
      );
      return response.json();
    };
    expect((await read(a.admin.headers)).capabilities.fields).toBe(true);
    expect((await read(member.headers)).capabilities.fields).toBe(false);
  });

  it("retains the no-create/no-delete layout route boundary", async () => {
    const route = await import("@/app/crm/v2.1/settings/layouts/route");
    expect(route).not.toHaveProperty("POST");
    expect(route).not.toHaveProperty("DELETE");
  });

  it("saves, shares, changes and deletes views, with each user's own choices", async () => {
    const input = (extra: object = {}) => ({
      custom_views: [
        {
          name: "Istanbul",
          fields: [{ api_name: "Full_Name" }, { api_name: "City" }],
          criteria: {
            group_operator: "OR",
            group: [
              { field: { api_name: "City" }, comparator: "equal", value: "Istanbul" },
              { field: { api_name: "State" }, comparator: "equal", value: "Istanbul" },
            ],
          },
          sort_by: "City",
          sort_order: "desc",
          access_type: "only_me",
          shared_to: [],
          ...extra,
        },
      ],
    });
    const mine = { headers: member.headers };
    const read = async (op: Operation, options: object = {}) => {
      const response = await call(op, undefined, options);
      expect(response.status).toBe(200);
      return (await response.json()).custom_views;
    };
    const created = await call(operations.createView, input(), mine);
    expect(created.status).toBe(200);
    const [view] = (await created.json()).custom_views;
    expect(view).toMatchObject({
      ...input().custom_views[0],
      system_defined: false,
      category: "created_by_me",
      editable: true,
      created_by: { id: member.ctx.userId },
    });
    const listed = async (options: object = {}) =>
      (await read(operations.views, options)).find((item: { id: string }) => item.id === view.id);
    // Only administrators see private views of other people.
    expect(await listed()).toMatchObject({ category: "other_users_views" });
    const duplicate = await call(operations.createView, input(), mine);
    expect(duplicate.status).toBe(400);
    expect((await duplicate.json()).details.fields).toEqual({ name: [expect.any(String)] });

    // Favourite, default and last use belong to one person.
    for (const change of [{ favorite: true }, { default: true }, { used: true }])
      expect((await call(operations.viewState, change, { ...mine, viewId: view.id })).status).toBe(
        200,
      );
    expect(await listed(mine)).toMatchObject({
      favorite: true,
      user_default: true,
      last_accessed_time: expect.any(String),
    });
    expect(await listed()).toMatchObject({
      favorite: false,
      user_default: false,
      last_accessed_time: null,
    });
    await call(operations.viewState, { default: true }, { ...mine, viewId: "all-leads" });
    expect(await listed(mine)).toMatchObject({ favorite: true, user_default: false });

    // Saved filters are the person's own too, and one change does not touch the others.
    const first = { id: "f1", name: "Hot ones", value: { filters: [{ itemId: "City" }] } };
    const change = (body: unknown) =>
      call(operations.viewState, body, { ...mine, viewId: view.id });
    const keep = (filter: unknown) => change({ save_filter: filter });
    expect((await keep(first)).status).toBe(200);
    await change({ used: true });
    expect(await listed(mine)).toMatchObject({ favorite: true, saved_filters: [first] });
    expect(await listed()).toMatchObject({ saved_filters: [] });
    for (const wrong of [
      "f1",
      { ...first, name: " " },
      { ...first, name: "x".repeat(101) },
      { ...first, value: null },
      { ...first, value: { text: "x".repeat(100_000) } },
    ])
      expect((await keep(wrong)).status).toBe(400);
    // Two browser tabs save at the same moment: each keeps the filter of the other.
    const others = Array.from({ length: 49 }, (_, index) => ({ ...first, id: `n${index}` }));
    const saved = await Promise.all(others.map(keep));
    expect(saved.every(({ status }) => status === 200)).toBe(true);
    expect((await keep({ ...first, id: "one-more" })).status).toBe(400);
    expect((await keep({ ...first, name: "Renamed" })).status).toBe(200);
    const names = (await listed(mine)).saved_filters as { id: string; name: string }[];
    expect(names).toHaveLength(50);
    expect(names[0]).toMatchObject({ id: "f1", name: "Renamed" });
    for (const { id } of names) await change({ delete_filter: id });
    expect(await listed(mine)).toMatchObject({ favorite: true, saved_filters: [] });
    for (const wrong of [{}, { favorite: 1 }, { other: true }, { delete_filter: 1 }])
      expect((await call(operations.viewState, wrong, { ...mine, viewId: view.id })).status).toBe(
        400,
      );
    expect(
      (await call(operations.viewState, { favorite: true }, { ...mine, viewId: "missing" })).status,
    ).toBe(404);

    // The administrator's own private view is unknown to the member.
    const own = await call(operations.createView, input({ name: "Private" }));
    const [hidden] = (await own.json()).custom_views;
    for (const op of [operations.view, operations.updateView, operations.deleteView])
      expect(
        (await call(op, input({ name: "Taken over" }), { ...mine, viewId: hidden.id })).status,
      ).toBe(404);
    const shared = input({
      name: "Private",
      access_type: "selected",
      shared_to: [{ type: "users", id: member.ctx.userId }],
    });
    expect((await call(operations.updateView, shared, { viewId: hidden.id })).status).toBe(200);
    const [seen] = await read(operations.view, { ...mine, viewId: hidden.id });
    expect(seen).toMatchObject({ category: "shared_with_me", editable: false });
    expect((await call(operations.deleteView, {}, { ...mine, viewId: hidden.id })).status).toBe(
      403,
    );
    const subjects = await call(operations.viewShareSubjects, undefined, mine);
    expect(await subjects.json()).toEqual({
      users: [{ id: a.ctx.userId, name: expect.any(String) }],
      roles: expect.arrayContaining([{ id: expect.any(String), name: expect.any(String) }]),
    });
    for (const id of [view.id, hidden.id])
      expect((await call(operations.deleteView, {}, { viewId: id })).status).toBe(200);
    expect(await listed(mine)).toBeUndefined();
    expect((await call(operations.updateView, input(), { viewId: "all-leads" })).status).toBe(404);
    expect((await call(operations.createView, input(), { headers: b.admin.headers })).status).toBe(
      404,
    );
    expect((await call(operations.createView, input(), { headers: new Headers() })).status).toBe(
      401,
    );
  });

  it("keeps tabs, orders and the dropdown with the person, and what a locked view fixes", async () => {
    const mine = { headers: member.headers, module: "Contacts" };
    const listed = async (options: object = { module: "Contacts" }) =>
      (await (await call(operations.views, undefined, options)).json()).custom_views as {
        id: string;
        tab: string | null;
        tab_time: string | null;
        user_sort: unknown;
        tabs_as_dropdown: boolean;
        locked?: boolean;
        list_settings: object;
      }[];
    const [one, two, three] = (await listed(mine)).map(({ id }) => id) as [string, string, string];
    const state = (viewId: string, body: unknown, options: object = mine) =>
      call(operations.viewState, body, { ...options, viewId });
    const all = (body: unknown, options: object = mine) =>
      call(operations.viewStates, body, options);
    const of = async (id: string, options: object = mine) =>
      (await listed(options)).find((item) => item.id === id);

    const sort = { field: "Email", order: "desc" };
    expect((await state(one, { tab: "open", used: true, sort })).status).toBe(200);
    expect((await state(one, { favorite: true })).status).toBe(200);
    expect(await of(one)).toMatchObject({
      tab: "open",
      tab_time: expect.any(String),
      user_sort: sort,
      tabs_as_dropdown: false,
    });
    // Nobody else's list changes.
    expect(await of(one, { module: "Contacts" })).toMatchObject({ tab: null, user_sort: null });
    await state(one, { tab: "pinned", sort: null });
    expect(await of(one)).toMatchObject({ tab: "pinned", user_sort: null });

    // What a browser held fills only what the account does not know: an order taken off stays off.
    const carried = [
      { id: three, tab: "open" },
      { id: two, tab: "closed" },
      { id: two, tab: "open", sort },
      { id: one, tab: "closed", sort },
      { id: "gone", tab: "open" },
    ];
    expect((await all({ carried })).status).toBe(200);
    expect(await of(one)).toMatchObject({ tab: "pinned", user_sort: null });
    const [second, third] = [await of(two), await of(three)];
    expect(second).toMatchObject({ tab: "open", user_sort: sort });
    expect(String(third?.tab_time) < String(second?.tab_time)).toBe(true);

    expect((await all({ as_dropdown: true })).status).toBe(200);
    expect((await listed(mine)).every((item) => item.tabs_as_dropdown)).toBe(true);
    expect((await listed()).some((item) => item.tabs_as_dropdown)).toBe(false);
    expect((await listed({ headers: member.headers })).some((v) => v.tabs_as_dropdown)).toBe(false);
    for (const wrong of [
      {},
      { as_dropdown: 1 },
      { carried: "all" },
      { carried: [{ tab: "open" }] },
      { carried: [{ id: one, tab: "gone" }] },
      { as_dropdown: true, other: 1 },
    ])
      expect((await all(wrong)).status).toBe(400);
    for (const wrong of [
      { tab: "gone" },
      { sort: "Email" },
      { sort: { field: "a b", order: "asc" } },
    ])
      expect((await state(one, wrong)).status).toBe(400);
    expect((await all({ as_dropdown: true }, { headers: new Headers() })).status).toBe(401);
    expect((await all({ as_dropdown: true }, { headers: b.admin.headers })).status).toBe(404);

    const input = (extra: object) => ({
      custom_views: [
        {
          name: "Locked one",
          fields: [{ api_name: "Full_Name" }, { api_name: "Email" }],
          access_type: "everyone",
          ...extra,
        },
      ],
    });
    const contacts = { module: "Contacts" };
    const created = await call(operations.createView, input({ locked: true }), contacts);
    const [locked] = (await created.json()).custom_views;
    expect(locked).toMatchObject({ locked: true, editable: true });
    // The people it is shared with can neither change nor reorder it; its owner still can.
    expect(await of(locked.id)).toMatchObject({ locked: true, editable: false });
    const change = input({ locked: false });
    expect((await call(operations.updateView, change, { ...mine, viewId: locked.id })).status).toBe(
      403,
    );
    expect((await state(locked.id, { sort })).status).toBe(403);
    expect((await state(locked.id, { settings: { columns: ["Email"] } })).status).toBe(403);
    expect((await state(locked.id, { settings: { wrap_text: false } })).status).toBe(200);
    expect((await state(locked.id, { tab: "open", favorite: true })).status).toBe(200);
    await all({ carried: [{ id: locked.id, sort, settings: { columns: ["Email"] } }] });
    expect(await of(locked.id)).toMatchObject({
      user_sort: null,
      list_settings: { wrap_text: false },
    });
    expect((await state(locked.id, { sort }, contacts)).status).toBe(200);
    // A caller that does not know about locks leaves it alone; a private view has none.
    const update = async (extra: object) =>
      (
        await (
          await call(operations.updateView, input(extra), { ...contacts, viewId: locked.id })
        ).json()
      ).custom_views[0];
    expect(await update({})).toMatchObject({ locked: true });
    expect(await update({ access_type: "only_me", locked: true })).toMatchObject({ locked: false });
    expect(
      (await call(operations.updateView, input({ locked: 1 }), { ...contacts, viewId: locked.id }))
        .status,
    ).toBe(400);
    await call(operations.deleteView, {}, { ...contacts, viewId: locked.id });
  });

  it("lets administrators lock a ready-made view for everybody else", async () => {
    const theirs = { headers: member.headers, module: "Contacts" };
    const mine = { module: "Contacts" };
    const viewId = "all-contacts";
    const lock = (body: unknown, options: object = mine, id = viewId) =>
      call(operations.viewLock, body, { ...options, viewId: id });
    const state = (body: unknown, options: object) =>
      call(operations.viewState, body, { ...options, viewId });
    const of = async (options: object) =>
      (
        (await (await call(operations.views, undefined, options)).json()).custom_views as {
          id: string;
          ready_lock?: object;
          user_sort: unknown;
          list_settings: object;
        }[]
      ).find((item) => item.id === viewId);
    const own = { sort: { field: "Email", order: "asc" }, settings: { columns: ["Email"] } };
    expect((await state(own, theirs)).status).toBe(200);
    expect((await lock({ locked: true }, theirs)).status).toBe(403);
    expect((await lock({ locked: 1 })).status).toBe(400);
    expect((await lock({ locked: true }, mine, "gone")).status).toBe(404);
    expect((await lock({ locked: true })).status).toBe(200);
    expect(await of(theirs)).toMatchObject({ ready_lock: { binds: true }, user_sort: null });
    expect((await of(theirs))?.list_settings).not.toHaveProperty("columns");
    expect((await state({ settings: { columns: ["Phone"] } }, theirs)).status).toBe(403);
    expect((await state({ sort: own.sort }, theirs)).status).toBe(403);
    expect((await state({ favorite: true }, theirs)).status).toBe(200);
    expect(await of(mine)).toMatchObject({ ready_lock: { binds: false } });
    expect((await state(own, mine)).status).toBe(200);
    // Their choice was kept and counts again once the view is open.
    expect((await lock({ locked: true })).status).toBe(200);
    expect((await lock({ locked: false })).status).toBe(200);
    // Only what changed something is in the audit log.
    const { entries } = await listAudit(a.ctx, { entity: "setting:list_views" });
    const about = { module: "Contacts", targetId: viewId, targetName: "All Contacts" };
    expect(entries).toMatchObject([
      { action: "unlocked", ...about },
      { action: "locked", ...about },
    ]);
    expect(await of(theirs)).toMatchObject({ user_sort: own.sort, list_settings: own.settings });
    expect(await of(theirs)).not.toHaveProperty("ready_lock");
    await state({ sort: null, settings: { columns: null } }, mine);
  });

  it("keeps the list settings of a view, of a module and of every list with the person", async () => {
    const contacts = { headers: member.headers, module: "Contacts" };
    const state = (viewId: string, settings: unknown) =>
      call(operations.viewState, { settings }, { ...contacts, viewId });
    const all = (body: unknown) => call(operations.viewStates, body, contacts);
    const listed = async (options: object = contacts) =>
      (await (await call(operations.views, undefined, options)).json()).custom_views as {
        id: string;
        list_settings: object;
      }[];
    const [one, two] = (await listed()).map(({ id }) => id) as [string, string];
    const of = async (id: string, options?: object) =>
      (await listed(options)).find((item) => item.id === id)?.list_settings;
    // What a browser held fills only what the account does not know.
    expect((await state(one, { columns: ["Email"], wrap_text: false })).status).toBe(200);
    expect((await all({ settings: { filter_open: false } })).status).toBe(200);
    const carried = [{ id: one, settings: { columns: ["Phone"], fixed: ["Phone"] } }];
    const carried_settings = { filter_open: true, presentation: "sheet", per_page: 50 };
    expect((await all({ carried, carried_settings })).status).toBe(200);
    const ofModule = { filter_open: false, presentation: "sheet", per_page: 50 };
    expect(await of(one)).toEqual({
      ...ofModule,
      columns: ["Email"],
      fixed: ["Phone"],
      wrap_text: false,
    });
    expect(await of(two)).toEqual(ofModule);
    // Only the page size counts in another module, and nothing for anybody else.
    const leads = await listed({ headers: member.headers, module: "Leads" });
    expect(leads[0]?.list_settings).toEqual({ per_page: 50 });
    expect(await of(one, { module: "Contacts" })).toEqual({});

    expect((await state(one, { widths: { Email: 120 }, columns: null })).status).toBe(200);
    expect(await of(one)).toEqual({
      ...ofModule,
      fixed: ["Phone"],
      widths: { Email: 120 },
      wrap_text: false,
    });
    for (const wrong of [
      { columns: [] },
      { columns: ["a b"] },
      { widths: { Email: "wide" } },
      { wrap_text: 1 },
      { per_page: 10 },
      "all",
      null,
    ])
      expect((await state(one, wrong)).status).toBe(400);
    for (const wrong of [
      { settings: { columns: ["Email"] } },
      { settings: { per_page: 0 } },
      { carried_settings: { per_page: null } },
      { carried: [{ id: one, settings: { columns: null } }] },
    ])
      expect((await all(wrong)).status).toBe(400);
  });

  it("reads saved related list columns from parent metadata in their own organization", async () => {
    const module = "Accounts";
    const expectedRevision = (await getRecordService(a.ctx).getModuleProjection(module)).revision;
    const command = {
      type: "relatedList.columns",
      listId: "contacts",
      module: "Contacts",
      fields: ["Full_Name", "Email"],
    };
    const body = { expectedRevision, command };
    expect(
      (await call(operations.patchLayout, body, { module, headers: member.headers })).status,
    ).toBe(403);
    expect((await call(operations.patchLayout, body, { module })).status).toBe(200);
    const read = await call(operations.module, {}, { module });
    expect((await read.json()).modules[0].related_list_columns).toEqual({
      contacts: { module: "Contacts", fields: ["Full_Name", "Email"] },
    });
    const foreign = await call(
      operations.module,
      {},
      { module, headers: b.admin.headers, org: b.org.slug },
    );
    expect((await foreign.json()).modules[0]).not.toHaveProperty("related_list_columns");
  });

  it("reads the saved order of a related list from parent metadata and lists by it", async () => {
    const module = "Accounts";
    const records = getRecordService(a.ctx);
    const save = async (
      sort: { field: string; order: string } | null,
      headers = a.admin.headers,
    ) => {
      const expectedRevision = (await records.getModuleProjection(module)).revision;
      const command = { type: "relatedList.sort", listId: "contacts", module: "Contacts", sort };
      return call(operations.patchLayout, { expectedRevision, command }, { module, headers });
    };
    const sorts = async () =>
      (await (await call(operations.module, {}, { module })).json()).modules[0].related_list_sorts;
    const sort = { field: "Full_Name", order: "asc" };
    expect((await save(sort, member.headers)).status).toBe(403);
    expect((await save({ ...sort, field: "Tag" })).status).toBe(400);
    expect((await save(sort)).status).toBe(200);
    expect(await sorts()).toEqual({ contacts: { module: "Contacts", ...sort } });
    const { entries } = await listAudit(a.ctx, { entity: "setting:modules_fields" });
    expect(entries.filter(({ module: of }) => of === module)).toContainEqual(
      expect.objectContaining({ action: "updated", targetName: null }),
    );

    // The page asks for the rows in that order, page by page.
    const account = await records.create(module, { Account_Name: "Sorted" });
    const Account_Name = { module, id: account.id };
    for (const Last_Name of "FKCAHDBGIEJ")
      await records.create("Contacts", { Last_Name, Account_Name });
    const { POST } = await import("@/app/crm/v2.2/[module]/bulk/route");
    const headers = new Headers(a.admin.headers);
    headers.set("X-CRM-ORG", a.org.slug);
    headers.set("Origin", origin);
    headers.set("Content-Type", "application/json");
    const names = async (page: number, order: string) => {
      const query = new URLSearchParams({
        ...{ cvid: "all-contacts", page: String(page), per_page: "10", fields: "Last_Name" },
        ...{ sort_by: sort.field, sort_order: order },
      });
      const filters = {
        field: { api_name: "Account_Name" },
        comparator: "equal",
        value: account.id,
      };
      const response = await POST(
        new Request(`${origin}/crm/v2.2/Contacts/bulk?${query}`, {
          method: "POST",
          headers,
          body: JSON.stringify({ filters }),
        }),
        { params: Promise.resolve({ module: "Contacts" }) },
      );
      expect(response.status).toBe(200);
      const { data } = (await response.json()) as { data: { Last_Name: string }[] };
      return data.map((row) => row.Last_Name);
    };
    expect([await names(1, "asc"), await names(2, "asc")]).toEqual([[..."ABCDEFGHIJ"], ["K"]]);
    expect(await names(1, "desc")).toEqual([..."KJIHGFEDCB"]);

    expect((await save(null)).status).toBe(200);
    expect(await sorts()).toBeUndefined();
  });

  it("applies a validation rule to the records of its own organization only", async () => {
    const rule = {
      field: "field:City",
      criteria: { field: "field:City", comparator: "equal", value: "Closed" },
      message: "This city is closed",
      executesOn: "create_edit",
      active: true,
    };
    const saved = await command(
      operations.createValidationRule,
      { type: "validationRule.save", rule },
      { module: "Leads" },
    );
    expect(saved.status).toBe(200);
    const input = { Last_Name: "Example", Company: "Example", City: "Closed" };
    await expect(getRecordService(a.ctx).create("Leads", input)).rejects.toMatchObject({
      fieldErrors: { City: ["This city is closed"] },
    });
    expect((await getRecordService(b.ctx).create("Leads", input)).fields.City).toBe("Closed");
    const listed = await (await call(operations.validationRules, {})).json();
    expect(listed.validation_rules).toMatchObject([rule]);
    expect((await call(operations.validationRules, {}, { headers: member.headers })).status).toBe(
      403,
    );
    const foreign = await call(
      operations.validationRules,
      {},
      { headers: b.admin.headers, org: b.org.slug },
    );
    expect((await foreign.json()).validation_rules).toEqual([]);
    const ruleId = listed.validation_rules[0].id;
    const deleted = await command(operations.deleteValidationRule, {
      type: "validationRule.delete",
      ruleId,
    });
    expect(deleted.status).toBe(200);
    expect((await getRecordService(a.ctx).create("Leads", input)).fields.City).toBe("Closed");
  });
});
