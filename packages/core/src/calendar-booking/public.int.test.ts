import { closeDb, createDb } from "@crm/db";
import { createRecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFixtureRecordService } from "../records/fixture";
import { forgetRecordStoresForTests } from "../records/fixture/open-store";
import { createRecordPersistence, installRecordPersistence } from "../records/persistence";
import { saveBusinessHours, setOrganizationTimeZone } from "../tenancy";
import { addTestMember, createTestOrganization } from "../testing";
import { hashPublicKey } from "../webforms";
import { defaultBookingConfig } from "./model";
import { handlePublicBooking } from "./public";
import { changeBookingForm, listBookingSettings } from "./settings";

const clock = () => new Date("2027-01-13T08:00:00.000Z");
const source = "127.0.0.1";
let db: ReturnType<typeof createDb>;
let tenant: Awaited<ReturnType<typeof createTenantDatabase>>;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
  tenant = await createTenantDatabase(db.$client, []);
  const repository = createRecordStoreRepository(tenant);
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
});
afterAll(async () => {
  installRecordPersistence(undefined);
  forgetRecordStoresForTests();
  if (db) await closeDb(db);
});

async function fixture() {
  const { ctx } = await createTestOrganization();
  const hostMember = await addTestMember(ctx, "member");
  await setOrganizationTimeZone(ctx, { timeZone: "UTC" });
  await saveBusinessHours(ctx, {
    weekStartsOn: 1,
    workDays: [1, 2, 3, 4, 5],
    workStart: "09:00",
    workEnd: "17:00",
  });
  await changeBookingForm(ctx, {
    action: "save",
    config: {
      ...defaultBookingConfig("meeting", true),
      name: "Consultation",
      hosts: [hostMember.ctx.userId],
      notice: 0,
      reschedule: 0,
      cancel: 0,
      place: "Online",
    },
  });
  const [form] = (await listBookingSettings(ctx)).forms;
  if (!form) throw new Error("Expected an active booking form");
  const send: typeof handlePublicBooking = (key, request, ip = source) =>
    handlePublicBooking(key, request, ip, undefined, clock);
  const view = await send(form.key, { action: "view" }, source);
  if (!("form" in view) || !view.form || !view.renderToken)
    throw new Error("Expected public booking details");
  const [host] = view.form.hosts;
  if (!host) throw new Error("Expected a bookable host");
  return {
    ctx,
    form,
    send,
    host: host.key,
    hostId: hostMember.ctx.userId,
    renderToken: view.renderToken,
  };
}
const start = "2027-01-13T10:00:00.000Z";
const details = { name: "Visitor", phone: "", location: "", trap: "", fields: {} };

describe("calendar booking persistence", () => {
  it("commits one of two simultaneous activities and exposes only free starts", async () => {
    const { ctx, form, send, host, hostId, renderToken } = await fixture();
    const slots = () =>
      send(form.key, { action: "slots", month: "2027-01", zone: "UTC", host, renderToken }, source);
    expect(await slots()).toContain(start);
    const outcome = await Promise.allSettled(
      ["first", "second"].map((label) =>
        send(
          form.key,
          {
            action: "book",
            ...details,
            email: `${label}@example.test`,
            renderToken,
            host,
            start,
          },
          source,
        ),
      ),
    );
    expect(outcome.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(outcome.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { code: "slot" },
    });
    expect(await slots()).not.toContain(start);
    const records = await createFixtureRecordService(ctx, { system: true }).list("Events", {
      viewId: "all-meetings",
      page: 1,
      perPage: 10,
    });
    expect(records.records).toHaveLength(1);
    expect(records.records[0]?.fields).toMatchObject({ Start_DateTime: start, Owner: hostId });
  });

  it("scopes forms, matches and tokens to the tenant and stores a token hash only", async () => {
    const left = await fixture();
    const right = await fixture();
    const email = "visitor@example.test";
    const result = await left.send(
      left.form.key,
      {
        action: "book",
        ...details,
        email,
        renderToken: left.renderToken,
        host: left.host,
        start,
      },
      source,
    );
    if (!("token" in result) || !result.token) throw new Error("Expected management token");
    const token = result.token;
    const [stored] = await tenant.withOrg(
      { orgId: left.ctx.orgId },
      async (tx) =>
        (
          await tx.query("select token_hash from calendar_bookings where form_id = $1", [
            left.form.id,
          ])
        ).rows,
    );
    expect(stored?.token_hash).toBe(hashPublicKey(token));
    const foreignRows = await tenant.withOrg({ orgId: right.ctx.orgId }, (tx) =>
      tx.query("select id from calendar_bookings where organization_id = $1", [left.ctx.orgId]),
    );
    expect(foreignRows.rowCount).toBe(0);
    await expect(
      right.send(
        right.form.key,
        {
          action: "manage",
          token,
          renderToken: right.renderToken,
        },
        source,
      ),
    ).rejects.toMatchObject({ code: "expired" });
    await expect(
      right.send(
        right.form.key,
        {
          action: "slots",
          month: "2027-01",
          zone: "UTC",
          host: right.host,
          renderToken: left.renderToken,
        },
        source,
      ),
    ).rejects.toMatchObject({ code: "expired" });
    await expect(
      left.send(
        left.form.key,
        {
          action: "book",
          ...details,
          email,
          renderToken: left.renderToken,
          host: left.host,
          start: "2027-01-13T11:30:00.000Z",
        },
        source,
      ),
    ).rejects.toMatchObject({ code: "duplicate" });
    await expect(
      left.send(
        left.form.key,
        {
          action: "move",
          start: "2027-01-13T11:00:00.000Z",
          host: left.host,
          token,
          renderToken: left.renderToken,
        },
        source,
      ),
    ).resolves.toMatchObject({ moved: true, confirmation: { start: "2027-01-13T11:00:00.000Z" } });
    await expect(
      left.send(
        left.form.key,
        {
          action: "cancel",
          token,
          renderToken: left.renderToken,
        },
        source,
      ),
    ).resolves.toEqual({ cancelled: true });
    await expect(
      left.send(
        left.form.key,
        {
          action: "manage",
          token,
          renderToken: left.renderToken,
        },
        source,
      ),
    ).rejects.toMatchObject({ code: "expired" });
  });
});
