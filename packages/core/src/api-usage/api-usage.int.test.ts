import { expect, it } from "vitest";
import { addTestMember, createTestOrganization } from "../testing";
import { countApiCall, flushApiUsage, readApiUsage } from ".";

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
    { ...record, userId: ctx.userId, done: 2, failed: 1 },
    {
      method: "GET",
      route: "/crm/v9/users",
      module: "",
      userId: member.userId,
      done: 1,
      failed: 0,
    },
  ]);
  // Written once: a second look does not add the same calls again.
  expect(await readApiUsage(ctx, 24, now)).toEqual(usage);
  expect((await readApiUsage(stranger, 24, now)).rows).toHaveLength(1);
  await expect(readApiUsage(member, 24)).rejects.toMatchObject({ code: "forbidden" });
});
