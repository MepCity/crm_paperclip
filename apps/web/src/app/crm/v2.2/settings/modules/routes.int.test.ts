import { listProfiles } from "@crm/core/access";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { describe, expect, it } from "vitest";
import * as record from "@/app/crm/v2.2/[module]/[recordId]/route";
import * as records from "@/app/crm/v2.2/[module]/route";
import * as deletion from "@/app/crm/v2.2/settings/modules/[module]/deletion/route";
import * as module from "@/app/crm/v2.2/settings/modules/[module]/route";
import * as modules from "@/app/crm/v2.2/settings/modules/route";

const PATH = "/crm/v2.2/settings/modules";
const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;

/** One person's requests to one organization. */
const as =
  (headers: Headers, org: string) =>
  async (
    handler: (request: Request, context: { params: Promise<never> }) => Promise<Response>,
    method: string,
    params: Record<string, string> = {},
    body?: unknown,
  ) => {
    const sent = new Headers(headers);
    sent.set("X-CRM-ORG", org);
    sent.set("Origin", origin);
    sent.set("Content-Type", "application/json");
    const response = await handler(
      new Request(`${origin}${PATH}`, {
        method,
        headers: sent,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      { params: Promise.resolve(params as never) },
    );
    return { status: response.status, body: await response.json().catch(() => null) };
  };
const sites = (profiles: readonly { id: string }[] = []) => ({
  modules: [{ singular_label: "Site", plural_label: "Sites", profiles }],
});

describe("settings/modules", () => {
  it("creates, shows, hides and deletes a module for one organization only", async () => {
    const { ctx, admin } = await createTestOrganization();
    const member = await addAccessTestMember(ctx);
    const other = await createTestOrganization();
    const ours = as(admin.headers, ctx.orgSlug);
    const theirs = as(other.admin.headers, other.ctx.orgSlug);
    const members = as(member.headers, ctx.orgSlug);
    const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");

    expect((await members(modules.POST, "POST", {}, sites())).status).toBe(403);
    const made = await ours(modules.POST, "POST", {}, sites([{ id: standard?.id ?? "" }]));
    expect(made).toMatchObject({
      status: 200,
      body: { modules: [{ api_name: "CustomModule1", visible: true }] },
    });
    const name = { module: "CustomModule1" };
    expect((await ours(modules.POST, "POST", {}, sites())).status).toBeGreaterThanOrEqual(400);
    expect((await members(modules.GET, "GET")).body.modules).toHaveLength(1);
    expect((await theirs(modules.GET, "GET")).body.modules).toEqual([]);

    const created = await ours(records.POST, "POST", name, { data: [{ Name: "Bridge" }] });
    expect(created.status).toBeLessThan(300);
    const recordId = created.body.data[0].details.id;
    expect((await ours(record.GET, "GET", { ...name, recordId })).status).toBe(200);
    for (const attempt of [
      () => theirs(record.GET, "GET", { ...name, recordId }),
      () => theirs(records.POST, "POST", name, { data: [{ Name: "Break in" }] }),
      () => theirs(deletion.GET, "GET", name),
      () => theirs(module.DELETE, "DELETE", name),
      () =>
        theirs(
          modules.PUT,
          "PUT",
          {},
          { modules: [{ api_name: "CustomModule1", visible: false }] },
        ),
    ])
      expect((await attempt()).status).toBe(404);

    const hide = { modules: [{ api_name: "CustomModule1", visible: false }] };
    expect((await members(modules.PUT, "PUT", {}, hide)).status).toBe(403);
    expect((await ours(modules.PUT, "PUT", {}, hide)).body.modules).toMatchObject([
      { visible: false },
    ]);
    expect((await ours(modules.PUT, "PUT", {}, { modules: [] })).status).toBe(400);
    // Names change elsewhere; a call that sends them here learns it and changes nothing.
    const renamed = {
      modules: [{ api_name: "CustomModule1", visible: true, plural_label: "Yards" }],
    };
    expect(await ours(modules.PUT, "PUT", {}, renamed)).toMatchObject({
      status: 400,
      body: { message: expect.stringContaining("plural_label") },
    });
    expect((await ours(modules.GET, "GET")).body.modules).toMatchObject([
      { plural_label: "Sites", visible: false },
    ]);

    expect((await members(module.DELETE, "DELETE", name)).status).toBe(403);
    expect((await ours(deletion.GET, "GET", name)).body.deletion).toMatchObject({
      records: 1,
      pointers: [],
      teamPointers: false,
    });
    expect((await ours(module.DELETE, "DELETE", { module: "Leads" })).status).toBe(404);
    expect((await ours(module.DELETE, "DELETE", name)).status).toBe(200);
    expect((await ours(record.GET, "GET", { ...name, recordId })).status).toBe(404);
    expect((await ours(modules.GET, "GET")).body.modules).toEqual([]);
  });
});
