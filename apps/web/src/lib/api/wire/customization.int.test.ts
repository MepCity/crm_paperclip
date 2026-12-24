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
  [operations.validationRules, () => import("@/app/crm/v2.2/settings/validation_rules/route")],
  [operations.views, () => import("@/app/crm/v9/settings/custom_views/route")],
  [operations.view, () => import("@/app/crm/v9/settings/custom_views/[viewId]/route")],
  [operations.createView, () => import("@/app/crm/v9/settings/custom_views/route")],
  [operations.updateView, () => import("@/app/crm/v9/settings/custom_views/[viewId]/route")],
  [operations.deleteView, () => import("@/app/crm/v9/settings/custom_views/[viewId]/route")],
  [operations.viewState, () => import("@/app/crm/v9/settings/custom_views/[viewId]/state/route")],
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
