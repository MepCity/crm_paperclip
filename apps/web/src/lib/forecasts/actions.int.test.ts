import type { OrgContext } from "@crm/core";
import { cloneProfile, listProfiles, updateProfile } from "@crm/core/access";
import type { ForecastInput, ForecastSettingsInput } from "@crm/core/forecasts";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { expect, it, vi } from "vitest";
import { forecasts } from "@/server/forecasts/service";
import {
  createForecast,
  deleteForecast,
  previewForecastSettings,
  saveForecastSettings,
  saveForecastTargets,
} from "./actions";

const requestHeaders = vi.hoisted(() => ({ current: new Headers() }));
vi.mock("next/headers", () => ({ headers: async () => requestHeaders.current }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const SETTINGS: ForecastSettingsInput = {
  model: "top_down",
  revenueField: "Amount",
  quantity: true,
  categories: {},
  stages: {},
};
const NONE = { deleted: 0, archived: 0 };
const year = new Date().getUTCFullYear();
const NEXT_MARCH: ForecastInput = {
  name: "Sales",
  measure: "revenue",
  unit: "period",
  year: year + 1,
  number: 3,
  criteria: null,
  targets: { company: 500 },
};
const refused = { status: "error", message: "You do not have permission to do this." };

async function addDeal(ctx: OrgContext, fields: Record<string, unknown>) {
  const service = createFixtureRecordService(ctx);
  const account = await service.create("Accounts", { Account_Name: "Buyer" });
  await service.create("Deals", {
    Account_Name: { module: "Accounts", id: account.id },
    Deal_Name: "Deal",
    Closing_Date: `${year + 1}-03-15`,
    Stage: "Closed Won",
    ...fields,
  } as never);
}

it("adds up stored deals of everyone, and only inside the organization", async () => {
  const { org, ctx, admin } = await createTestOrganization();
  const foreign = await createTestOrganization();
  const rep = await addAccessTestMember(ctx, { profile: "standard", role: "Manager" });
  await addDeal(ctx, { Amount: 100.25 });
  await addDeal(rep.ctx, { Amount: 200.5 });
  await addDeal(rep.ctx, { Amount: 40, Stage: "Qualification" });
  await addDeal(rep.ctx, { Amount: 9999, Closing_Date: `${year + 1}-04-01` });
  await addDeal(foreign.ctx, { Amount: 7777 });

  requestHeaders.current = new Headers(admin.headers);
  expect(await previewForecastSettings(org.slug, SETTINGS)).toMatchObject({ value: NONE });
  expect(await saveForecastSettings(org.slug, SETTINGS, NONE)).toMatchObject({
    status: "success",
  });
  const created = await createForecast(org.slug, NEXT_MARCH);
  if (created.status !== "success") throw new Error(created.message);

  const { forecast } = await forecasts().get(ctx, created.value);
  expect(forecast.tree.figures.closed).toEqual({ count: 2, value: 300.75 });
  expect(forecast.tree.figures.pipeline).toEqual({ count: 1, value: 40 });
  // A person sees the part of the hierarchy that is theirs.
  const own = await forecasts().get(rep.ctx, created.value);
  expect(own.forecast.tree.figures.closed).toEqual({ count: 1, value: 200.5 });
  await expect(forecasts().get(foreign.ctx, created.value)).rejects.toThrow();
});

it("refuses on the server what a member may not do", async () => {
  const { org, ctx, admin } = await createTestOrganization();
  requestHeaders.current = new Headers(admin.headers);
  await saveForecastSettings(org.slug, SETTINGS, NONE);
  const created = await createForecast(org.slug, NEXT_MARCH);
  if (created.status !== "success") throw new Error(created.message);

  const member = await addAccessTestMember(ctx, { profile: "standard", role: "Manager" });
  requestHeaders.current = new Headers(member.headers);
  expect(await previewForecastSettings(org.slug, SETTINGS)).toEqual(refused);
  expect(await saveForecastSettings(org.slug, SETTINGS, NONE)).toEqual(refused);
  expect((await createForecast(org.slug, NEXT_MARCH)).status).toBe("error");
  expect((await deleteForecast(org.slug, created.value)).status).toBe("error");
  expect((await saveForecastTargets(org.slug, created.value, { company: 1 })).status).toBe("error");
  expect((await forecasts().get(ctx, created.value)).forecast.tree.target.amount).toBe(500);
});

it("closes forecasts to a profile without the permission", async () => {
  const { org, ctx } = await createTestOrganization();
  const standard = (await listProfiles(ctx)).find((profile) => profile.kind === "standard");
  const clone = await cloneProfile(ctx, {
    sourceProfileId: standard?.id as string,
    name: "No forecasts",
  });
  await updateProfile(ctx, {
    profileId: clone.id,
    permissions: {
      ...clone.permissions,
      features: { ...clone.permissions.features, forecasts: { view: false } },
    },
  });
  const member = await addAccessTestMember(ctx, { profile: clone.id });
  requestHeaders.current = new Headers(member.headers);
  expect(await createForecast(org.slug, NEXT_MARCH)).toEqual(refused);
  await expect(forecasts().overview(member.ctx)).rejects.toThrow();
});
