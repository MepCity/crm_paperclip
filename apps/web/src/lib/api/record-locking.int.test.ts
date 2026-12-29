import {
  cloneProfile,
  getProfile,
  listProfiles,
  type ProfilePermissions,
  updateProfile,
} from "@crm/core/access";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { POST as LOCK } from "@/app/crm/v2.2/[module]/[recordId]/actions/lock/route";
import { POST as UNLOCK } from "@/app/crm/v2.2/[module]/[recordId]/actions/unlock/route";
import { GET as INFO } from "@/app/crm/v2.2/[module]/[recordId]/locking_information/route";
import { PUT as SAVE } from "@/app/crm/v2.2/[module]/[recordId]/route";
import { POST as SEND } from "@/app/crm/v2.2/mail/messages/route";
import * as settings from "@/app/crm/v2.2/settings/record_locking_configurations/route";
import { getRecordService } from "@/lib/records";

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const PATH = "/crm/v2.2/settings/record_locking_configurations?module=Leads";
type Member = Awaited<ReturnType<typeof addAccessTestMember>>;
type Handler = (
  request: Request,
  context: { params?: Promise<{ module: string; recordId: string }> },
) => Promise<Response>;

const configuration = {
  manual: true,
  automatic: true,
  rules: [
    {
      name: "Junk",
      criteria: { field: "Lead_Status", comparator: "equal", value: "Junk Lead" },
    },
  ],
  exemptProfiles: [] as string[],
  restrictedActions: ["edit", "send_email"],
  editableFields: ["Phone"],
};

describe("record locking over HTTP", () => {
  let org: Awaited<ReturnType<typeof createTestOrganization>>;
  let other: Awaited<ReturnType<typeof createTestOrganization>>;
  let admin: Member;
  let otherAdmin: Member;
  let locker: Member;
  let plain: Member;

  async function call(
    handler: Handler,
    as: { headers: Headers },
    method: string,
    path: string,
    { recordId = "", body, slug = org.org.slug }: Record<string, unknown> = {},
  ) {
    const headers = new Headers(as.headers);
    headers.set("Origin", origin);
    headers.set("X-CRM-ORG", String(slug));
    headers.set("Content-Type", "application/json");
    const response = await handler(
      new Request(new URL(path, origin), {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      { params: Promise.resolve({ module: "Leads", recordId: String(recordId) }) },
    );
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }
  const lead = async (owner: string, fields = {}) => {
    const service = getRecordService(org.ctx);
    const { id } = await service.create("Leads", { Last_Name: "Lock", Company: "Co", ...fields });
    await service.changeOwner("Leads", [id], owner);
    return id;
  };
  const lock = (as: Member, recordId: string, reason: unknown = "Signed") =>
    call(LOCK as Handler, as, "POST", `/crm/v2.2/Leads/${recordId}/actions/lock`, {
      recordId,
      body: { reason },
    });
  const info = (as: Member, recordId: string) =>
    call(INFO as Handler, as, "GET", `/crm/v2.2/Leads/${recordId}/locking_information`, {
      recordId,
    });

  beforeAll(async () => {
    org = await createTestOrganization();
    other = await createTestOrganization();
    const administrator = async (ctx: typeof org.ctx) => {
      const profile = (await listProfiles(ctx)).find((p) => p.kind === "administrator");
      if (!profile) throw new Error("Administrator profile missing");
      return addAccessTestMember(ctx, { profile: profile.id });
    };
    admin = await administrator(org.ctx);
    otherAdmin = await administrator(other.ctx);
    const standard = (await listProfiles(org.ctx)).find((p) => p.kind === "standard");
    if (!standard) throw new Error("Standard profile missing");
    const { permissions } = await getProfile(org.ctx, standard.id);
    const withLock = async (name: string, modules: string[]) => {
      const { id } = await cloneProfile(org.ctx, { sourceProfileId: standard.id, name });
      await updateProfile(org.ctx, {
        profileId: id,
        permissions: {
          ...permissions,
          tools: { ...permissions.tools, lock: modules },
        } as ProfilePermissions,
      });
      return addAccessTestMember(org.ctx, { profile: id });
    };
    locker = await withLock("May lock", ["Leads"]);
    plain = await withLock("May not lock", []);
  });

  it("keeps the configuration to those who customize modules, and to one organization", async () => {
    expect(await call(settings.GET as Handler, admin, "GET", PATH)).toMatchObject({
      status: 200,
      body: { configuration: null, actions: expect.arrayContaining(["convert"]) },
    });
    for (const [handler, method, body] of [
      [settings.GET, "GET", undefined],
      [settings.PUT, "PUT", configuration],
      [settings.DELETE, "DELETE", undefined],
    ] as const)
      expect((await call(handler as Handler, locker, method, PATH, { body })).status).toBe(403);
    expect(
      (await call(settings.PUT as Handler, admin, "PUT", PATH, { body: configuration })).status,
    ).toBe(200);
    expect(
      (await call(settings.GET as Handler, admin, "GET", PATH)).body.configuration,
    ).toMatchObject({ manual: true, rules: [{ name: "Junk" }], editableFields: ["Phone"] });
    const elsewhere = await call(settings.GET as Handler, otherAdmin, "GET", PATH, {
      slug: other.org.slug,
    });
    expect(elsewhere.body.configuration).toBeNull();
  });

  it("refuses a malformed configuration, an unknown module and an unknown profile", async () => {
    const put = (body: unknown, path = PATH) =>
      call(settings.PUT as Handler, admin, "PUT", path, { body });
    expect((await put({ ...configuration, extra: 1 })).status).toBe(400);
    expect((await put(null)).status).toBe(400);
    expect((await put({ ...configuration, restrictedActions: ["fly"] })).status).toBe(400);
    expect((await put({ ...configuration, exemptProfiles: ["nobody"] })).status).toBe(400);
    expect((await put(configuration, PATH.replace("Leads", "Nothing"))).status).toBe(404);
  });

  it("locks and unlocks by hand for a profile with the permission", async () => {
    const id = await lead(locker.user.id);
    expect((await info(locker, id)).body).toEqual({ canLock: true, lock: null });
    expect((await info(plain, id)).body?.canLock ?? false).toBe(false);
    expect((await lock(plain, id)).status).not.toBe(200);
    expect((await lock(locker, id, 7)).status).toBe(400);
    expect((await lock(locker, id, " ")).status).toBe(400);
    const locked = await lock(locker, id);
    expect(locked).toMatchObject({
      status: 200,
      body: { canLock: false, lock: { source: "manual", reason: "Signed", canUnlock: true } },
    });
    const change = (fields: object) =>
      call(SAVE as Handler, locker, "PUT", `/crm/v2.2/Leads/${id}`, {
        recordId: id,
        body: { data: [fields] },
      });
    const refused = await change({ Company: "Other" });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect((await change({ Phone: "555" })).status).toBe(200);
    expect(
      await call(UNLOCK as Handler, locker, "POST", `/crm/v2.2/Leads/${id}/actions/unlock`, {
        recordId: id,
      }),
    ).toMatchObject({ status: 200, body: { canLock: true, lock: null } });
    expect((await change({ Company: "Other" })).status).toBe(200);
  });

  it("answers for no record of another organization", async () => {
    const id = await lead(locker.user.id);
    for (const [handler, method, name] of [
      [INFO, "GET", "locking_information"],
      [LOCK, "POST", "actions/lock"],
      [UNLOCK, "POST", "actions/unlock"],
    ] as const)
      expect(
        (
          await call(handler as Handler, otherAdmin, method, `/crm/v2.2/Leads/${id}/${name}`, {
            recordId: id,
            slug: other.org.slug,
            ...(name === "actions/lock" ? { body: { reason: "x" } } : {}),
          })
        ).status,
      ).toBe(404);
  });

  it("refuses an email written on a record whose lock forbids it", async () => {
    const id = await lead(locker.user.id, { Lead_Status: "Junk Lead" });
    const send = (record: unknown) =>
      call(SEND as Handler, locker, "POST", "/crm/v2.2/mail/messages", { body: { record } });
    expect(JSON.stringify((await send({ module: "Leads", id })).body)).toContain("locked");
    // Not even whether it is locked is told about a record nobody of this organization has.
    expect((await send({ module: "Leads", id: "404404" })).status).toBe(404);
    const free = await lead(locker.user.id);
    // Past the lock, the permission to send is what stops it.
    expect((await send({ module: "Leads", id: free })).body).toMatchObject({
      code: "mail_sending_closed",
    });
  });

  it("removes the configuration with its locks", async () => {
    const id = await lead(locker.user.id, { Lead_Status: "Junk Lead" });
    expect((await info(locker, id)).body.lock).toMatchObject({
      source: "rule",
      canUnlock: false,
      rule: { name: "Junk" },
    });
    expect((await call(settings.DELETE as Handler, admin, "DELETE", PATH)).status).toBe(204);
    expect((await info(locker, id)).body).toEqual({ canLock: false, lock: null });
  });
});
