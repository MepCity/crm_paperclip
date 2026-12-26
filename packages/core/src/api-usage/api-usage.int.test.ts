import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";
import { listProfiles, setMemberAccess } from "../access";
import { getNotificationService } from "../notifications";
import { removeMember, withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import { addTestMember, createTestOrganization } from "../testing";
import {
  countApiCall,
  flushApiUsage,
  readApiCredits,
  readApiUsage,
  readApiUsageNotices,
  saveApiUsageNotices,
} from ".";

afterEach(() => vi.unstubAllEnvs());

it("counts calls by the hour, apart for each organization", async () => {
  const { ctx } = await createTestOrganization();
  const { ctx: member } = await addTestMember(ctx, "member");
  const { ctx: stranger } = await createTestOrganization();
  const now = new Date();
  const earlier = new Date(now.getTime() - 3_600_000);
  const record = { method: "GET", route: "/crm/v2.2/{module}/{recordId}", module: "Leads" };
  countApiCall(ctx, { ...record, ok: true }, earlier);
  await flushApiUsage();
  countApiCall(ctx, { ...record, ok: true }, now);
  countApiCall(ctx, { ...record, ok: false }, now);
  countApiCall(member, { method: "GET", route: "/crm/v9/users", ok: true }, now);
  countApiCall(stranger, { ...record, ok: true }, now);
  countApiCall(ctx, { ...record, ok: true }, new Date(now.getTime() - 30 * 86_400_000));

  const usage = await readApiUsage(ctx, 24, now);
  expect(usage.hours).toHaveLength(24);
  expect(usage.hours.slice(-2)).toMatchObject([
    { done: 1, failed: 0 },
    { done: 2, failed: 1 },
  ]);
  expect(usage.rows).toEqual([
    {
      ...record,
      userId: ctx.userId,
      applicationId: "crm",
      applicationName: "",
      done: 2,
      failed: 1,
    },
    {
      method: "GET",
      route: "/crm/v9/users",
      module: "",
      userId: member.userId,
      applicationId: "crm",
      applicationName: "",
      done: 1,
      failed: 0,
    },
  ]);
  // Written once: a second look does not add the same calls again.
  expect(await readApiUsage(ctx, 24, now)).toEqual(usage);
  expect((await readApiUsage(stranger, 24, now)).rows).toHaveLength(1);
  await expect(readApiUsage(member, 24)).rejects.toMatchObject({ code: "forbidden" });
});

it("keeps counts together and uses the latest recorded name of a renamed application", async () => {
  const { ctx } = await createTestOrganization();
  const start = Math.floor(Date.now() / 60_000) * 60_000;
  const call = { method: "GET", route: "/crm/v2.2/users", ok: true };
  countApiCall(
    ctx,
    { ...call, application: { id: "widget:map", name: "Map viewer" } },
    new Date(start + 500),
  );
  await flushApiUsage();
  countApiCall(ctx, { ...call, application: { id: "widget:map", name: "Map" } }, new Date(start));
  countApiCall(
    ctx,
    { ...call, application: { id: "script:map", name: "Map viewer" } },
    new Date(start),
  );
  expect((await readApiUsage(ctx, 24)).rows).toMatchObject([
    { applicationId: "widget:map", applicationName: "Map viewer", done: 2 },
    { applicationId: "script:map", applicationName: "Map viewer", done: 1 },
  ]);
});

const noticeList = async (ctx: OrgContext) =>
  (await getNotificationService().list(ctx, { kind: "api_usage_threshold" })).items;

const addCalls = (ctx: OrgContext, amount: number) => {
  for (let index = 0; index < amount; index++)
    countApiCall(ctx, { method: "GET", route: "/crm/v2.2/users", ok: index !== 1 });
};

it("notifies eligible recipients once per threshold and again after the rolling window falls", async () => {
  vi.stubEnv("CRM_API_DAILY_CREDIT_LIMIT", "10");
  const { ctx } = await createTestOrganization();
  const { ctx: other } = await addTestMember(ctx, "admin");
  const { ctx: outsider } = await createTestOrganization();
  const settings = { enabled: true, thresholds: [80, 100], recipients: [ctx.userId, other.userId] };
  expect(await readApiUsageNotices(ctx)).toEqual({
    enabled: false,
    thresholds: [80, 100],
    recipients: [],
  });
  await expect(
    saveApiUsageNotices(ctx, { ...settings, thresholds: [80, 80] }),
  ).rejects.toMatchObject({
    code: "validation",
  });
  await expect(
    saveApiUsageNotices(ctx, { ...settings, recipients: [outsider.userId] }),
  ).rejects.toMatchObject({
    code: "validation",
  });
  await saveApiUsageNotices(ctx, settings);

  addCalls(ctx, 7);
  await flushApiUsage();
  expect(await noticeList(ctx)).toHaveLength(0);
  addCalls(ctx, 1);
  await flushApiUsage();
  const first = { percent: 80, used: 8, limit: 10 };
  expect(await noticeList(ctx)).toMatchObject([{ actor: null, subject: first }]);
  expect(await noticeList(other)).toMatchObject([{ actor: null, subject: first }]);

  addCalls(ctx, 2);
  await flushApiUsage();
  addCalls(ctx, 1);
  await flushApiUsage();
  expect(await readApiCredits(ctx)).toEqual({ used: 11, limit: 10 });
  expect((await noticeList(ctx)).map(({ subject }) => subject)).toEqual([
    { percent: 100, used: 10, limit: 10 },
    first,
  ]);

  const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
  if (!standard) throw new Error("Missing standard profile");
  await setMemberAccess(ctx, { userId: other.userId, profileId: standard.id });
  await expect(
    saveApiUsageNotices({ ...other, accessVersion: undefined }, settings),
  ).rejects.toMatchObject({ code: "forbidden" });

  // The older credits are still in the seven-day history, outside the current window.
  await withOrg(ctx, (tx) =>
    tx.execute(sql`
    UPDATE api_usage SET bucket = bucket - interval '24 hours'
    WHERE organization_id = ${ctx.orgId}`),
  );
  expect(await readApiCredits(ctx)).toEqual({ used: 0, limit: 10 });
  addCalls(ctx, 8);
  await flushApiUsage();
  expect(await noticeList(ctx)).toHaveLength(3);
  expect((await noticeList(ctx))[0]?.subject).toEqual(first);
  expect(await noticeList(other)).toEqual([]);
  expect(await noticeList(outsider)).toEqual([]);
  await withOrg(ctx, async (tx) => {
    const { rows } =
      await tx.execute(sql`SELECT id FROM notifications WHERE organization_id = ${ctx.orgId}
      AND recipient_user_id = ${other.userId} AND kind = 'api_usage_threshold'`);
    expect(rows).toHaveLength(2);
  });

  await removeMember(ctx, { userId: other.userId });
  expect((await readApiUsageNotices(ctx)).recipients).toEqual([ctx.userId]);
});

it("sends one notice across two server processes flushing at the same time", async () => {
  vi.stubEnv("CRM_API_DAILY_CREDIT_LIMIT", "10");
  const { ctx } = await createTestOrganization();
  await saveApiUsageNotices(ctx, { enabled: true, thresholds: [80], recipients: [ctx.userId] });

  const probe = (route: string) => {
    const child = spawn(
      process.execPath,
      [
        createRequire(import.meta.url).resolve("tsx/cli"),
        fileURLToPath(new URL("./flush-probe.ts", import.meta.url)),
        JSON.stringify(ctx),
        "8",
        route,
      ],
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    const ready = once(createInterface({ input: child.stdout }), "line");
    const ended = once(child, "exit");
    return { child, ready, ended };
  };
  const servers = [probe("/crm/v2.2/users"), probe("/crm/v2.2/settings/modules")];
  try {
    expect(await Promise.all(servers.map(({ ready }) => ready))).toEqual([["ready"], ["ready"]]);
    for (const { child } of servers) child.stdin.end("flush\n");
    expect(await Promise.all(servers.map(({ ended }) => ended))).toEqual([
      [0, null],
      [0, null],
    ]);
  } finally {
    for (const { child } of servers) if (child.exitCode === null) child.kill();
  }
  expect(await noticeList(ctx)).toMatchObject([{ subject: { percent: 80, used: 8, limit: 10 } }]);
  expect(await readApiCredits(ctx)).toEqual({ used: 16, limit: 10 });
});
