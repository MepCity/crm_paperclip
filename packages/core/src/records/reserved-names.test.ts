import { describe, expect, it } from "vitest";
import { CustomizationService } from "../customization/service";
import type { CustomizationField } from "../customization/types";
import type { OrgContext } from "../tenancy/types";
import { createFixtureRecordService } from "./fixture";
import { CurrencyService } from "./fixture/currency-service";
import { fixtureCustomizationPort, fixtureSchemaCoordinator } from "./fixture/metadata-projection";
import { PipelineService } from "./fixture/pipeline-service";
import { ScoringService } from "./fixture/scoring-service";
import { TerritoryService } from "./fixture/territory-service";
import { isReservedFieldName, SYSTEM_FIELD_NAMES } from "./reserved-names";

let next = 0;
const field = (apiName: string): CustomizationField => ({
  ...{ id: `own-${apiName}`, lifecycle: "active", apiName, label: "Own", dataType: "text" },
  ...{ required: false, readOnly: false, unique: false, massUpdate: true },
  views: { view: true, create: true, edit: true, quickCreate: true },
});

/** An organization that made fields with these names before they were reserved. */
function organization(...names: string[]) {
  const orgId = `org-names-${++next}`;
  const ctx: OrgContext = {
    ...{ orgId, orgSlug: orgId, orgName: orgId, userId: "admin", role: "admin" },
  };
  const records = createFixtureRecordService(ctx, {
    ...{ system: true, listMemberIds: async () => ["admin"] },
  });
  const own = async (module: string) => {
    const { metadata } = fixtureSchemaCoordinator();
    const { revision } = metadata.readEffectiveSync(orgId, module);
    await metadata.applyPatch(orgId, module, revision, { addFields: names.map(field) });
  };
  const create = async (more: Record<string, unknown>) => {
    const account = await records.create("Accounts", {
      Account_Name: "Port",
      Industry: "Education",
    });
    return records.create("Deals", {
      ...{ Deal_Name: "Harbour", Stage: "Qualification", Closing_Date: "2027-01-01" },
      ...{ Account_Name: { module: "Accounts", id: account.id }, Amount: 100 },
      ...more,
    } as never);
  };
  return { ctx, records, own, create, territories: new TerritoryService(ctx) };
}
const settle = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    () => undefined,
  );

/** Every feature that brings a field along, in the order somebody could start them. */
const features: Record<string, (org: ReturnType<typeof organization>) => Promise<unknown>> = {
  territories: async ({ territories }) => {
    await territories.start("scratch");
    await territories.save({
      ...{ name: "World", description: "", parentId: null, managerId: null, memberIds: [] },
      ...{ permission: "read", rules: { Accounts: null, Leads: null, Deals: null } },
    });
    await territories.settled();
  },
  teams: ({ records }) =>
    records.dealTeams.configure(
      {
        layoutIds: ["Deals:layout:default"],
        roles: [{ name: "Engineer", active: true, revenue: 0, overlay: 0 }],
        ...{ preferred: false, splits: { revenue: true, overlay: false } },
      },
      0,
    ),
  currencies: async ({ ctx }) => {
    const look = { prefixSymbol: true, decimalPlaces: 2 };
    const service = new CurrencyService(ctx);
    await service.confirmHome({ isoCode: "TRY", symbol: "TL", ...look });
    const dollar = { isoCode: "USD", symbol: "$", exchangeRate: 40, isActive: true };
    await service.add({ ...dollar, ...look });
  },
  pipelines: async ({ ctx }) => {
    const service = new PipelineService(ctx);
    const { revision } = await service.read();
    const stages = ["Needs Analysis", "Closed Won", "Closed Lost"];
    await service.savePipeline(revision, { name: "Renewal", isDefault: false, stages });
  },
  scoring: ({ ctx }) =>
    new ScoringService(ctx).save({
      ...{ name: "Rule", module: "Deals", active: true },
      fieldRules: [
        {
          ...{ id: "a", points: 5 },
          criteria: { field: "Deal_Name", comparator: "is_not_empty", value: null },
        },
      ],
    } as never),
};

describe("names the server uses itself", () => {
  const shipped = new Set(
    fixtureSchemaCoordinator()
      .metadata.readEffectiveSync("org-names-0", "Deals")
      .fields.map(({ apiName }) => apiName),
  );

  it.each(SYSTEM_FIELD_NAMES)("keeps an own field called %s and all it holds", async (name) => {
    // A name that deals have from the start was never free there.
    if (shipped.has(name)) return;
    const org = organization(name);
    await org.own("Deals");
    const { id } = await org.create({ [name]: "North" });
    const holds = async (value: string, when: string) => {
      const read = (await org.records.get("Deals", id)).fields[name];
      expect([when, read]).toEqual([when, value]);
      const { fields } = await org.records.getModule("Deals");
      expect(fields.filter(({ apiName }) => apiName === name)).toMatchObject([{ custom: true }]);
    };
    await holds("North", "before");
    for (const [feature, start] of Object.entries(features)) {
      // Some features refuse to start beside such a field, which keeps it as well.
      await settle(start(org));
      await holds("North", feature);
      await org.records.update("Deals", id, { Next_Step: feature });
      await holds("North", `an edit with ${feature}`);
    }
    await org.records.update("Deals", id, { [name]: "South" });
    await holds("South", "its own edit");
    await settle(org.territories.activate(false));
    await settle(org.records.dealTeams.activate(false));
    await org.records.update("Deals", id, { Next_Step: "off" });
    await holds("South", "all off");
  });

  it.each([...SYSTEM_FIELD_NAMES, "territories", "id", "Anything__s"])(
    "refuses a new field called %s",
    async (name) => {
      expect(isReservedFieldName(name)).toBe(true);
      const { ctx } = organization();
      const port = fixtureCustomizationPort();
      const service = new CustomizationService(ctx, port, true);
      const { revision } = await port.readEffective(ctx.orgId, "Deals");
      const { id: _id, lifecycle: _lifecycle, ...input } = field(name);
      const command = { type: "field.create" as const, field: input };
      await expect(
        service.execute("Deals", { expectedRevision: revision, command }, ["field.create"]),
      ).rejects.toMatchObject({ code: "validation" });
    },
  );

  it("leaves ordinary names free", () => {
    for (const name of ["Territory", "Deal_Team", "Score_Card", "Region", "Bus"])
      expect(isReservedFieldName(name)).toBe(false);
  });

  it("puts records in territories beside an own field with that name", async () => {
    const org = organization("Territories");
    await org.own("Accounts");
    const { records, territories } = org;
    const education = { field: "Industry", comparator: "equal", value: "Education" };
    await territories.start("scratch");
    const north = await territories.save({
      ...{ name: "North", description: "", parentId: null, managerId: null, memberIds: [] },
      permission: "read",
      rules: { Accounts: { rows: [education], pattern: "1" }, Leads: null, Deals: null },
    } as never);
    await territories.settled();
    const { id } = await records.create("Accounts", {
      ...{ Account_Name: "Port", Industry: "Education", Territories: "West" },
    });
    const read = async () => (await records.get("Accounts", id)).fields;
    expect(await read()).toMatchObject({ Territories: "West", Territories__s: [north.id] });
    expect((await records.territories.of("Accounts", id))?.assigned).toMatchObject([
      { id: north.id },
    ]);
    // Deals have no such field, so theirs is called as everywhere.
    const names = (await records.getModule("Deals")).fields.map(({ apiName }) => apiName);
    expect(names).toContain("Territories");
    expect(names).not.toContain("Territories__s");
    await territories.activate(false);
    expect(await read()).toMatchObject({ Territories: "West" });
    expect(await read()).not.toHaveProperty("Territories__s");
    await territories.activate(true);
    await territories.settled();
    expect(await read()).toMatchObject({ Territories: "West", Territories__s: [north.id] });
  });
});
