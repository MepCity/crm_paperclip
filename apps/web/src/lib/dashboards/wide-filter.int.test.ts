import type { OrgContext } from "@crm/core";
import { cloneProfile, listProfiles, putModuleDefaults } from "@crm/core/access";
import type { DashboardComponent, DashboardInput } from "@crm/core/dashboards";
import { maskingSettings, saveMaskingSettings } from "@crm/core/masking";
import { type MaskingInput, NO_MASKING } from "@crm/core/masking/model";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { getRecordService } from "@/lib/records";
import {
  checkWideFilter,
  dashboardPort,
  findDashboard,
  listComponentRecords,
  runComponents,
  savedWideFilter,
  wideFilterOffer,
} from "./dashboards";

let owner: OrgContext;
let member: OrgContext;
const born = { field: "Date_of_Birth", comparator: "equal", value: "1980-05-01" } as const;

const component = (id: string, module: string, more: object = {}) =>
  ({
    ...{ id, type: "kpi", title: id, module, criteria: null, reportId: null, grouping: null },
    ...{ measure: { function: "count" }, dateField: "Created_Time", order: "group", limit: null },
    ...{ period: null, compare: false, target: null, rows: [], width: 6, height: 3 },
    ...more,
  }) as unknown as DashboardComponent;
async function dashboard(filter: DashboardInput["filter"], components: DashboardComponent[]) {
  const made = await (await dashboardPort()).create(
    owner,
    {
      ...{ name: crypto.randomUUID(), description: "", folder: "", period: null },
      ...{ access: "everyone", sharedUsers: [], sharedRoles: [], components },
      ...(filter ? { filter } : {}),
    },
    { idempotencyKey: crypto.randomUUID() },
  );
  if (!made.ok) throw new Error(JSON.stringify(made.error));
  return made.value.id;
}
const opened = async (who: OrgContext, id: string) => {
  const found = await findDashboard(who, id);
  if (!found) throw new Error("not there");
  return found;
};

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  vi.stubEnv("CRM_DATABASE_URL", url.toString());
  const { ctx } = await createTestOrganization();
  owner = { ...ctx, accessVersion: undefined };
  const profiles = await listProfiles(ctx);
  const standard = profiles.find(({ kind }) => kind === "standard")?.id ?? "";
  const admin = profiles.find(({ kind }) => kind === "administrator")?.id ?? "";
  const { id } = await cloneProfile(ctx, { sourceProfileId: standard, name: "Masked" });
  member = { ...(await addAccessTestMember(ctx, { profile: id })).ctx, accessVersion: undefined };
  await putModuleDefaults(ctx, {
    defaults: ["Leads", "Contacts"].map((module) => ({
      module,
      level: "public_read_write_delete",
    })),
  } as Parameters<typeof putModuleDefaults>[1]);
  const records = getRecordService(ctx);
  await records.create("Contacts", { Last_Name: "Yılmaz", Date_of_Birth: "1980-05-01" });
  await records.create("Contacts", { Last_Name: "Demir", Date_of_Birth: "1990-05-01" });
  await records.create("Leads", { Last_Name: "Kaya", Company: "Mep" });
  const { revision: _, ...off } = NO_MASKING;
  await saveMaskingSettings(
    owner,
    {
      ...off,
      enabled: true,
      fields: { Contacts: { Date_of_Birth: { style: "full", count: null, profiles: [admin] } } },
    } as MaskingInput,
    (await maskingSettings(owner)).revision,
  );
}, 120_000);
afterAll(() => vi.unstubAllEnvs());

it("does not offer or keep a filter by a field that somebody only sees the mask of", async () => {
  const id = await dashboard({ module: "Contacts", fields: ["Date_of_Birth", "Owner"] }, [
    component("all", "Contacts"),
  ]);
  const names = async (who: OrgContext) =>
    (await wideFilterOffer(who, await opened(who, id)))?.fields.map(({ apiName }) => apiName);
  expect((await names(owner))?.sort()).toEqual(["Date_of_Birth", "Owner"]);
  expect(await names(member)).toEqual(["Owner"]);
  const board = await opened(member, id);
  expect(await checkWideFilter(owner, board, born)).toMatchObject({ criteria: born });
  expect(await checkWideFilter(member, board, born)).toBeNull();
  // Kept before the field was masked: the dashboard shows its numbers and no errors.
  await (await dashboardPort()).setFilter(member, id, born);
  expect(await savedWideFilter(member, board)).toBeNull();
});

it("tells nothing when one component is asked by such a field", async () => {
  const id = await dashboard(undefined, [
    component("one", "Contacts", { filter: { fields: ["Date_of_Birth"], criteria: null } }),
  ]);
  const { components } = await opened(member, id);
  const asked = { one: { criteria: born } };
  expect(await runComponents(owner, components, null, asked)).toMatchObject({
    results: [{ state: "ready" }],
  });
  expect((await runComponents(member, components, null, asked)).results[0]?.state).not.toBe(
    "ready",
  );
});

it("narrows the numbers it fits, and the records behind them", async () => {
  const id = await dashboard({ module: "Contacts", fields: ["Date_of_Birth"] }, [
    component("contacts", "Contacts"),
    component("leads", "Leads"),
    component("mixed", "Contacts", {
      type: "monitor",
      rows: ["Contacts", "Leads"].map((module) => ({
        title: module,
        ...{ module, criteria: null, measure: { function: "count" }, dateField: "Created_Time" },
      })),
    }),
  ]);
  const board = await opened(owner, id);
  const wide = await checkWideFilter(owner, board, born);
  if (!wide) throw new Error("refused");
  const count = async (part: string, narrowed: boolean) =>
    (
      await listComponentRecords(owner, board, {
        component: part,
        ...(narrowed ? { wide: born } : {}),
      })
    )?.result.rowCount;
  const run = await runComponents(owner, board.components, null, {}, wide);
  expect(run.unfiltered).toEqual(["leads", "mixed"]);
  expect(await count("contacts", false)).toBeGreaterThan(1);
  expect(await count("contacts", true)).toBe(1);
  expect(await count("leads", true)).toBe(await count("leads", false));
});

it("does not open a dashboard that is no longer shared, whatever was kept for it", async () => {
  const id = await dashboard({ module: null, fields: ["Owner"] }, [component("a", "Leads")]);
  const mine = { field: "Owner", comparator: "equal", value: member.userId } as const;
  const port = await dashboardPort();
  expect((await port.setFilter(member, id, mine)).ok).toBe(true);
  const { id: _, revision, ...stored } = await opened(owner, id);
  const { name, description, folder, period, components, filter } = stored;
  const input = {
    id,
    name,
    description,
    folder,
    period,
    components,
    sharedUsers: [],
    sharedRoles: [],
  };
  const hidden = await port.update(
    owner,
    { ...input, ...(filter ? { filter } : {}), access: "private" },
    { expectedRevision: revision ?? 0 },
  );
  expect(hidden.ok).toBe(true);
  expect(await findDashboard(member, id)).toBeNull();
  expect((await port.setFilter(member, id, mine)).ok).toBe(false);
});
