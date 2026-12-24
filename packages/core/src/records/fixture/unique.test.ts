import { describe, expect, it } from "vitest";
import { addTestFields, everyField } from "../../customization/test-fields";
import { ConflictError } from "../../errors";
import type { FieldDataType, FieldDefinition, RecordData } from "../contract";
import { createFixtureRecordService } from "./index";
import { assertUniqueFieldValues, assertUniqueOverrides } from "./unique";
import { trackedCopy } from "./versioned-map";

const makeField = (
  overrides: Partial<FieldDefinition> & { apiName: string; dataType: FieldDataType },
): FieldDefinition => ({
  label: overrides.label ?? overrides.apiName,
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: true,
  views: { view: true, create: true, edit: true, quickCreate: true },
  ...overrides,
});

describe("assertUniqueFieldValues", () => {
  it("is silent when no fields are marked unique", () => {
    const fields: FieldDefinition[] = [
      makeField({ apiName: "Company", label: "Company", dataType: "text", unique: false }),
      makeField({ apiName: "Email", label: "Email", dataType: "email", unique: false }),
    ];
    const records: RecordData[] = [
      { id: "rec-1", fields: { Company: "Acme Corp", Email: "contact@example.com" } },
      { id: "rec-2", fields: { Company: "Acme Corp", Email: "contact@example.com" } },
    ];
    expect(() => assertUniqueFieldValues(fields, records)).not.toThrow();
  });

  it("throws ConflictError when two different records share the same unique field value", () => {
    const fields: FieldDefinition[] = [
      makeField({ apiName: "Email", label: "Email Address", dataType: "email", unique: true }),
    ];
    const records: RecordData[] = [
      { id: "rec-1", fields: { Email: "contact@example.com" } },
      { id: "rec-2", fields: { Email: "contact@example.com" } },
    ];
    expect(() => assertUniqueFieldValues(fields, records)).toThrow(ConflictError);

    try {
      assertUniqueFieldValues(fields, records);
      expect.unreachable("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictError);
      const conflict = error as ConflictError;
      expect(conflict.code).toBe("conflict");
      expect(conflict.message).toBe("Email Address is already in use.");
    }
  });

  it("does not report conflict when the same record contains the unique value", () => {
    const fields: FieldDefinition[] = [
      makeField({ apiName: "Code", label: "Code", dataType: "text", unique: true }),
    ];
    const record: RecordData = { id: "rec-1", fields: { Code: "IDENTICAL" } };
    // Same record evaluated multiple times in the iterable
    expect(() => assertUniqueFieldValues(fields, [record, record])).not.toThrow();
  });

  it("treats email unique field values as case-insensitive", () => {
    const fields: FieldDefinition[] = [
      makeField({ apiName: "Email", label: "Email", dataType: "email", unique: true }),
    ];
    const records: RecordData[] = [
      { id: "rec-1", fields: { Email: "Alice@Example.COM" } },
      { id: "rec-2", fields: { Email: "alice@example.com" } },
    ];
    expect(() => assertUniqueFieldValues(fields, records)).toThrow(ConflictError);

    try {
      assertUniqueFieldValues(fields, records);
      expect.unreachable("should have thrown");
    } catch (error) {
      const conflict = error as ConflictError;
      expect(conflict.message).toBe("Email is already in use.");
    }
  });

  it("treats non-email text unique field values as case-sensitive", () => {
    const fields: FieldDefinition[] = [
      makeField({ apiName: "Code", label: "Code", dataType: "text", unique: true }),
    ];
    const records: RecordData[] = [
      { id: "rec-1", fields: { Code: "ALPHA" } },
      { id: "rec-2", fields: { Code: "alpha" } },
    ];
    // Different cases in text fields do not conflict
    expect(() => assertUniqueFieldValues(fields, records)).not.toThrow();

    // But identical case conflicts
    const recordsWithConflict: RecordData[] = [
      ...records,
      { id: "rec-3", fields: { Code: "ALPHA" } },
    ];
    expect(() => assertUniqueFieldValues(fields, recordsWithConflict)).toThrow(ConflictError);
  });

  it("compares lookup field values by id", () => {
    const fields: FieldDefinition[] = [
      makeField({ apiName: "Account", label: "Account Name", dataType: "lookup", unique: true }),
    ];
    const records: RecordData[] = [
      {
        id: "rec-1",
        fields: {
          Account: { id: "acc-100", module: "Accounts", name: "Acme Corporation" },
        },
      },
      {
        id: "rec-2",
        fields: {
          Account: { id: "acc-100", module: "Accounts", name: "Different Display Name" },
        },
      },
    ];
    expect(() => assertUniqueFieldValues(fields, records)).toThrow(ConflictError);

    try {
      assertUniqueFieldValues(fields, records);
      expect.unreachable("should have thrown");
    } catch (error) {
      const conflict = error as ConflictError;
      expect(conflict.message).toBe("Account Name is already in use.");
    }

    // Different id does not conflict
    const recordsDifferentId: RecordData[] = [
      {
        id: "rec-1",
        fields: {
          Account: { id: "acc-100", module: "Accounts", name: "Acme Corporation" },
        },
      },
      {
        id: "rec-2",
        fields: {
          Account: { id: "acc-200", module: "Accounts", name: "Beta LLC" },
        },
      },
    ];
    expect(() => assertUniqueFieldValues(fields, recordsDifferentId)).not.toThrow();
  });

  it("skips null and undefined unique field values without conflict", () => {
    const fields: FieldDefinition[] = [
      makeField({ apiName: "Email", label: "Email", dataType: "email", unique: true }),
    ];
    const records: RecordData[] = [
      { id: "rec-1", fields: { Email: null } },
      { id: "rec-2", fields: { Email: null } },
      { id: "rec-3", fields: {} },
    ];
    expect(() => assertUniqueFieldValues(fields, records)).not.toThrow();
  });

  it("detects conflict on second unique field when records are provided as single-use iterator", () => {
    const fields: FieldDefinition[] = [
      makeField({ apiName: "Email", label: "Email", dataType: "email", unique: true }),
      makeField({ apiName: "Phone", label: "Phone", dataType: "phone", unique: true }),
    ];
    const recordsMap = new Map<string, RecordData>([
      ["rec-1", { id: "rec-1", fields: { Email: "first@example.com", Phone: "12345" } }],
      ["rec-2", { id: "rec-2", fields: { Email: "second@example.com", Phone: "12345" } }],
    ]);

    expect(() => assertUniqueFieldValues(fields, recordsMap.values())).toThrow(ConflictError);

    try {
      assertUniqueFieldValues(fields, recordsMap.values());
      expect.unreachable("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictError);
      const conflict = error as ConflictError;
      expect(conflict.message).toBe("Phone is already in use.");
    }
  });
});

describe("assertUniqueOverrides", () => {
  const fields = [
    { apiName: "Email", label: "Email", dataType: "email", unique: true },
    { apiName: "Code", label: "Code", dataType: "text", unique: true },
  ] as unknown as FieldDefinition[];
  const refusal = (work: () => void) => {
    try {
      work();
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  };

  it("refuses what a look at every record refuses, write after write", () => {
    let state = 11;
    const below = (count: number) => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((state / 2_147_483_648) * count);
    };
    const values = () => ({
      ...(below(3)
        ? { Email: ["a@x.test", "A@X.test", "b@x.test", "c@x.test", null][below(5)] }
        : {}),
      ...(below(3) ? { Code: ["k", "K", "7", null, null, null][below(6)] } : {}),
    });
    let records = new Map<string, RecordData>();
    const seen = { kept: 0, refused: 0 };
    for (let write = 0; write < 400; write++) {
      const overrides = new Map(
        Array.from({ length: 1 + below(2) }, () => [`r${below(8)}`, values()] as const),
      ) as Map<string, RecordData["fields"]>;
      const after = trackedCopy(records);
      for (const [id, change] of overrides)
        after.set(id, { id, fields: { ...records.get(id)?.fields, ...change } });
      const expected = refusal(() => assertUniqueFieldValues(fields, after.values()));
      const before = [...records.values()];
      expect(refusal(() => assertUniqueOverrides(fields, records, overrides))).toBe(expected);
      expect([...records.values()]).toEqual(before);
      if (expected) seen.refused++;
      else {
        seen.kept++;
        records = after;
        if (!below(6)) records.delete(`r${below(8)}`);
      }
    }
    expect(Math.min(seen.kept, seen.refused)).toBeGreaterThan(30);
  });
});

describe("a unique field of a module whose rules look at its other records", () => {
  it("knows the value that the write before has stored", async () => {
    const ctx = { orgId: "unique-hook", orgSlug: "s", orgName: "S", userId: "alice" };
    const admin = { ...ctx, role: "admin" as const };
    const service = createFixtureRecordService(admin);
    await addTestFields(
      admin,
      "Campaigns",
      everyField.filter(({ apiName }) => apiName === "Note"),
    );
    const viewId = (await service.listViews("Campaigns"))[0]?.id ?? "";
    const { records } = await service.list("Campaigns", { viewId, page: 1, perPage: 10 });
    const [top, one, other] = records.map(({ id }) => id) as [string, string, string];
    const parent = { module: "Campaigns", id: top };
    await service.update("Campaigns", one, { Parent_Campaign: parent, Note: "first" });
    await service.update("Campaigns", one, { Note: "second" });
    await expect(service.update("Campaigns", other, { Note: "second" })).rejects.toThrow(
      ConflictError,
    );
    await service.update("Campaigns", other, { Note: "first" });
  });
});
