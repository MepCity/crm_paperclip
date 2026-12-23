import { beforeAll, describe, expect, it, vi } from "vitest";
import { createFixtureRecordService } from "../records/fixture";
import { fixtureCustomizationPort } from "../records/fixture/metadata-projection";
import type { OrgContext } from "../tenancy/types";
import type { CustomizationCommand } from "./commands";
import { CustomizationService } from "./service";
import { addTestFields, everyField, fieldBase, fieldOptions, retireTestField } from "./test-fields";

const org = (orgId: string): OrgContext => ({
  orgId,
  orgName: "Numbers",
  orgSlug: orgId,
  userId: "rep",
  role: "admin",
  timeZone: "America/New_York",
  orgTimeZone: "Europe/Istanbul",
});
const customize = async (ctx: OrgContext, command: CustomizationCommand) =>
  new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
    "Leads",
    {
      expectedRevision: (await createFixtureRecordService(ctx).getModuleProjection("Leads"))
        .revision,
      command,
    },
    [command.type],
  );
const fieldId = async (ctx: OrgContext, apiName: string) =>
  (await createFixtureRecordService(ctx).getModuleProjection("Leads")).fields.find(
    (field) => field.apiName === apiName,
  )?.id ?? "";
const number = everyField.filter((field) => field.dataType === "autonumber");
const setFormat = async (
  ctx: OrgContext,
  autoNumber: { prefix: string; start: number; suffix: string },
  renumber?: true,
) =>
  customize(ctx, {
    type: "field.patch",
    fieldId: await fieldId(ctx, "Number"),
    properties: { autoNumber },
    ...(renumber ? { renumber } : {}),
  });

describe("an auto number an organization added", () => {
  const make = async (ctx: OrgContext, name: string) =>
    createFixtureRecordService(ctx).create("Leads", { Last_Name: name, Company: "Mep" });

  it("carries the day of the organization, not of the person who saves", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-31T21:30:00Z"), toFake: ["Date"] });
    try {
      const ctx = org("auto-dates");
      await addTestFields(ctx, "Leads", number);
      await setFormat(ctx, { prefix: "T-{DD}{MM}{YYYY}-", start: 7, suffix: "/{YY}{X}" });
      expect((await make(ctx, "Yılmaz")).fields.Number).toBe("T-01012027-7/27{X}");
    } finally {
      vi.useRealTimers();
    }
  });

  it("never gives a number twice, however many are saved at once", async () => {
    const ctx = org("auto-parallel");
    await addTestFields(ctx, "Leads", number);
    const made = await Promise.all(Array.from({ length: 200 }, (_, n) => make(ctx, `L${n}`)));
    const given = new Set(made.map((record) => record.fields.Number));
    expect(given.size).toBe(200);
    expect(given).toContain("K-206/26");
  });

  it("goes on after the numbers in use when its format changes and changes back", async () => {
    const ctx = org("auto-format");
    await addTestFields(ctx, "Leads", number);
    await make(ctx, "A");
    await make(ctx, "B");
    await setFormat(ctx, { prefix: "M-", start: 1, suffix: "" });
    expect((await make(ctx, "C")).fields.Number).toBe("M-1");
    await setFormat(ctx, { prefix: "K-", start: 7, suffix: "/26" });
    expect((await make(ctx, "D")).fields.Number).toBe("K-9/26");
    await setFormat(ctx, { prefix: "K-", start: 100, suffix: "/26" });
    expect((await make(ctx, "E")).fields.Number).toBe("K-100/26");
  });

  it("numbers existing records again on request, those in the recycle bin included", async () => {
    const ctx = org("auto-again");
    const service = createFixtureRecordService(ctx);
    const early = await make(ctx, "Before the field");
    const binned = await make(ctx, "In the bin");
    await service.delete("Leads", [binned.id]);
    await addTestFields(ctx, "Leads", number);
    expect((await service.get("Leads", early.id)).fields.Number ?? null).toBeNull();
    await setFormat(ctx, { prefix: "N", start: 1, suffix: "" }, true);
    const query = { viewId: "all-leads", page: 1, perPage: 100 } as const;
    const { records } = await service.list("Leads", query);
    const numbers = records.map((record) => String(record.fields.Number));
    expect(new Set(numbers).size).toBe(records.length);
    expect(numbers.every((value) => /^N\d+$/.test(value))).toBe(true);
    const last = Math.max(...numbers.map((value) => Number(value.slice(1))));
    // The two newest rows are the ones made here; the binned one came last.
    const first = (await service.get("Leads", early.id)).fields;
    expect(first.Number).toBe(`N${last}`);
    expect(first.Modified_Time).toBe(early.fields.Modified_Time);
    expect((await make(ctx, "After")).fields.Number).toBe(`N${last + 2}`);
  });

  it("keeps its numbers through deletion and restore of the field", async () => {
    const ctx = org("auto-restore");
    await addTestFields(ctx, "Leads", number);
    const { id } = await make(ctx, "A");
    const field = await fieldId(ctx, "Number");
    await retireTestField(ctx, "Leads", "Number");
    await make(ctx, "While deleted");
    await customize(ctx, { type: "field.restore", fieldId: field });
    expect((await createFixtureRecordService(ctx).get("Leads", id)).fields.Number).toBe("K-7/26");
    expect((await make(ctx, "B")).fields.Number).toBe("K-8/26");
  });

  it("refuses to number the records of another kind of field", async () => {
    const ctx = org("auto-refuse");
    await addTestFields(ctx, "Leads", number);
    const id = await fieldId(ctx, "Last_Name");
    await expect(
      customize(ctx, { type: "field.patch", fieldId: id, properties: {}, renumber: true }),
    ).rejects.toThrow();
  });
});

describe("a radio field", () => {
  const ctx = org("radio");
  const radio = everyField.filter((field) => field.radio);
  beforeAll(() => addTestFields(ctx, "Leads", radio));

  it("holds one of its options and nothing else", async () => {
    const service = createFixtureRecordService(ctx);
    const lead = { Last_Name: "Yılmaz", Company: "Mep" };
    const { id } = await service.create("Leads", { ...lead, Grade: "gold" });
    await expect(service.update("Leads", id, { Grade: "tin" })).rejects.toThrow();
    await expect(service.create("Leads", { ...lead, Grade: "tin" })).rejects.toThrow();
    await service.update("Leads", id, { Grade: null });
    expect((await service.get("Leads", id)).fields.Grade).toBeNull();
  });

  it("takes three options at most and belongs to a pick list", async () => {
    const patch = async (apiName: string, properties: object) =>
      customize(ctx, { type: "field.patch", fieldId: await fieldId(ctx, apiName), properties });
    await expect(
      patch("Grade", { picklist: fieldOptions("gold", "silver", "tin", "iron") }),
    ).rejects.toThrow("at most 3");
    await expect(
      customize(ctx, {
        type: "field.create",
        field: { ...fieldBase, ...radio[0], apiName: "Wrong", label: "Wrong", dataType: "text" },
      } as CustomizationCommand),
    ).rejects.toThrow();
    await patch("Grade", { radio: { style: "group", show: "selected" } });
  });
});
