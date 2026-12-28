import { describe, expect, it } from "vitest";
import { ValidationError } from "../../errors";
import type {
  Comparator,
  Criteria,
  FieldDefinition,
  FieldValue,
  RecordData,
  SortSpec,
} from "../contract";
import { dealsMetadata } from "./deals/metadata";
import { duplicateGroups, globalSearchMatcher, searchableText } from "./discovery";
import { leadsMetadata } from "./metadata";
import * as query from "./query";

const { listSearchMatcher } = query;
const leadFields = new Map(leadsMetadata.fields.map((field) => [field.apiName, field]));
const matches = (
  row: RecordData,
  criteria: Criteria,
  now: query.CriteriaRuntime,
  fields: ReadonlyMap<string, FieldDefinition> = leadFields,
) => query.matches(row, criteria, now, fields);
const validateCriteria = (
  criteria: Criteria,
  fields: ReadonlyMap<string, FieldDefinition> = leadFields,
) => query.validateCriteria(criteria, fields);
const sortRecords = (
  rows: readonly RecordData[],
  sort: SortSpec,
  fields: ReadonlyMap<string, FieldDefinition> = leadFields,
) => query.sortRecords(rows, sort, fields);

const runtime = { now: new Date("2026-01-05T12:00:00.000Z"), userId: "test-owner" };
const record = (field: string, value: FieldValue): RecordData => ({
  id: "1",
  fields: { [field]: value },
});

describe("panel predicate boundaries", () => {
  it.each([
    ["First_Name", "Alpha"],
    ["Email", "a@example.test"],
    ["Phone", "123"],
    ["Lead_Status", "Contacted"],
    ["Annual_Revenue", 0],
    ["No_of_Employees", 0],
    ["Latitude", 0],
    ["Email_Opt_Out", false],
    ["Owner", "test-owner"],
    ["Created_Time", "2026-01-05T00:00:00.000Z"],
  ] as const)(
    "%s emptiness distinguishes null/empty/missing from populated values",
    (field, populated) => {
      for (const comparator of ["is_empty", "is_not_empty"] as const) {
        const criterion: Criteria = { field, comparator, value: null };
        validateCriteria(criterion);
        for (const empty of [null, ""])
          expect(matches(record(field, empty), criterion, runtime)).toBe(comparator === "is_empty");
        expect(matches({ id: "1", fields: {} }, criterion, runtime)).toBe(
          comparator === "is_empty",
        );
        expect(matches(record(field, populated), criterion, runtime)).toBe(
          comparator === "is_not_empty",
        );
      }
    },
  );
  it("negative owner and picklist membership matches empty values but preserves case", () => {
    for (const [field, expected] of [
      ["Owner", "test-owner"],
      ["Lead_Status", "Contacted"],
    ]) {
      const criterion: Criteria = {
        field: field as string,
        comparator: "not_equal",
        value: [expected as string],
      };
      validateCriteria(criterion);
      expect(matches(record(field as string, null), criterion, runtime)).toBe(true);
      expect(matches(record(field as string, ""), criterion, runtime)).toBe(true);
      expect(matches(record(field as string, expected as string), criterion, runtime)).toBe(false);
      expect(
        matches(record(field as string, (expected as string).toUpperCase()), criterion, runtime),
      ).toBe(true);
    }
  });
  it("only numeric != matches an empty numeric value", () => {
    for (const comparator of [
      "equal",
      "not_equal",
      "less_than",
      "less_equal",
      "greater_than",
      "greater_equal",
      "between",
      "not_between",
    ] as const) {
      const criterion: Criteria = {
        field: "Annual_Revenue",
        comparator,
        value: comparator === "between" || comparator === "not_between" ? [10, 20] : 10,
      };
      validateCriteria(criterion);
      for (const empty of [null, ""])
        expect(matches(record("Annual_Revenue", empty), criterion, runtime)).toBe(
          comparator === "not_equal",
        );
    }
  });
  it("range endpoints are inclusive and negative/decimal numbers compare numerically", () => {
    const criterion: Criteria = {
      field: "Annual_Revenue",
      comparator: "between",
      value: [-2.5, 0],
    };
    validateCriteria(criterion);
    expect(
      [-2.5001, -2.5, -1, 0, 0.0001].map((value) =>
        matches(record("Annual_Revenue", value), criterion, runtime),
      ),
    ).toEqual([false, true, true, true, false]);
    for (const value of [NaN, Infinity, -Infinity])
      expect(() =>
        validateCriteria({ field: "Annual_Revenue", comparator: "equal", value }),
      ).toThrow(ValidationError);
  });
  it("bigint digit strings compare safely beyond the safe integer range", () => {
    const fields = new Map([
      ["Big", { apiName: "Big", dataType: "bigint" }],
    ]) as unknown as Parameters<typeof matches>[3];
    const hit = (stored: string, comparator: string, value: FieldValue) =>
      matches(
        record("Big", stored),
        { field: "Big", comparator, value } as Criteria,
        runtime,
        fields,
      );
    expect(hit("9007199254740993", "equal", 9007199254740992)).toBe(false);
    expect(hit("9007199254740993", "greater_than", 9007199254740991)).toBe(true);
    expect(hit("-9007199254740993", "less_than", -9007199254740991)).toBe(true);
    expect(hit("9007199254740993", "between", [0, 9007199254740991])).toBe(false);
    expect(hit("100", "between", [100, 200])).toBe(true);
    expect(hit("100", "less_equal", 100)).toBe(true);
  });

  it("periods re-evaluate Sunday to Monday and preserve leap-day month boundaries", () => {
    const week: Criteria = {
      field: "Created_Time",
      comparator: "equal",
      value: { token: "PERIOD", name: "THIS_WEEK" },
    };
    const sunday = record("Created_Time", "2026-01-04T23:59:59.999Z");
    expect(matches(sunday, week, { ...runtime, now: new Date("2026-01-04T23:59:59.999Z") })).toBe(
      true,
    );
    expect(matches(sunday, week, { ...runtime, now: new Date("2026-01-05T00:00:00.000Z") })).toBe(
      false,
    );
    const month: Criteria = {
      field: "Created_Time",
      comparator: "equal",
      value: { token: "PERIOD", name: "PREVIOUS_MONTH" },
    };
    const march = { ...runtime, now: new Date("2024-03-01T00:00:00.000Z") };
    expect(matches(record("Created_Time", "2024-02-29T23:59:59.999Z"), month, march)).toBe(true);
    expect(matches(record("Created_Time", "2024-03-01T00:00:00.000Z"), month, march)).toBe(false);
  });
});

describe("inventory text filters", () => {
  const def = (apiName: string, dataType: FieldDefinition["dataType"]): FieldDefinition => ({
    apiName,
    label: apiName,
    dataType,
    massUpdate: false,
    views: { create: true, edit: true, view: true, quickCreate: false },
    required: false,
    readOnly: false,
    unique: false,
  });
  const fields = new Map([["Solution_Number", def("Solution_Number", "autonumber")]]);
  it("Solution Number autonumber matches as text", () => {
    const criterion: Criteria = { field: "Solution_Number", comparator: "contains", value: "1002" };
    validateCriteria(criterion, fields);
    expect(matches(record("Solution_Number", "SOL-1002"), criterion, runtime, fields)).toBe(true);
    expect(matches(record("Solution_Number", "SOL-2001"), criterion, runtime, fields)).toBe(false);
  });
});

describe("list search", () => {
  it.each([
    ["SAN. VE TIC.", "san ve tic", true],
    ["SANAYI VE TICARET", "san ve tic", true],
    ["San.ve Tic.", "san ve tic", true],
    ["MAKINA VE SAN.", "san makina", true],
    ["San ve Tic", "san. ve tic", true],
    ["SANAYI VE TICARET", "san bulunmaz", false],
    ["TASARIM Makina", "asar makina", false],
    ["ŞİŞE İMALATI", "imal sise", true],
    ["+90 555 1122334", "2233", true],
    ["sales.office@example.test", "sales.office@example.test", true],
    ["sales.office@example.test", "exam off", true],
    ["sales.office@example.test", "lice.test", false],
    ["SAN. VE TIC.", ".", true],
    ["SAN VE TIC", ".", false],
  ])("matches %j against %j as %s", (stored, typed, expected) => {
    expect(listSearchMatcher(typed, ["Company"])?.(record("Company", stored))).toBe(expected);
  });

  it("allows word prefixes in different searchable fields", () => {
    const row = { id: "1", fields: { Company: "Metal Sanayi", Email: "sales@example.test" } };
    expect(listSearchMatcher("exam san", ["Company", "Email"])?.(row)).toBe(true);
    expect(listSearchMatcher("exam san", ["Company"])?.(row)).toBe(false);
    expect(listSearchMatcher("metal missing", ["Company", "Email"])?.(row)).toBe(false);
  });
});

describe("Turkish and English text rules", () => {
  const cities = ["İstanbul", "ILGAZ", "INFO"] as const;
  it.each([
    ["İstanbul", ["istanbul", "İSTANBUL", "ISTANBUL"]],
    ["ILGAZ", ["ılgaz", "ilgaz", "Ilgaz"]],
    ["INFO", ["info", "Info"]],
  ] as const)("finds %s in every spelling of its case", (stored, queries) => {
    const row = record("City", stored);
    const city = leadsMetadata.fields.filter((field) => field.apiName === "City");
    for (const query of queries) {
      for (const comparator of ["equal", "contains", "starts_with", "ends_with"] as const)
        expect(matches(row, { field: "City", comparator, value: query }, runtime)).toBe(true);
      expect(
        matches(row, { field: "City", comparator: "not_contains", value: query }, runtime),
      ).toBe(false);
      expect(listSearchMatcher(query, ["City"])?.(row)).toBe(true);
      expect(globalSearchMatcher(city, query, searchableText)(row)).toBe(true);
      const twin = { id: "2", fields: { City: query } };
      expect(duplicateGroups([row, twin], ["City"], city, new Set())).toHaveLength(1);
    }
    for (const other of cities.filter((name) => name !== stored))
      expect(listSearchMatcher(other, ["City"])?.(row)).toBe(false);
  });

  it("finds without accents but filters, compares and groups duplicates with them", () => {
    const row = record("City", "Şahinbey");
    const city = leadsMetadata.fields.filter((field) => field.apiName === "City");
    for (const query of ["sahin", "ŞAHİN", "SAHIN"]) {
      expect(listSearchMatcher(query, ["City"])?.(row)).toBe(true);
      expect(globalSearchMatcher(city, query, searchableText)(row)).toBe(true);
    }
    for (const comparator of ["contains", "starts_with"] as const)
      expect(matches(row, { field: "City", comparator, value: "sahin" }, runtime)).toBe(false);
    expect(matches(row, { field: "City", comparator: "equal", value: "sahinbey" }, runtime)).toBe(
      false,
    );
    const twin = { id: "2", fields: { City: "Sahinbey" } };
    expect(duplicateGroups([row, twin], ["City"], city, new Set())).toEqual([]);
  });

  it("sorts by the Turkish alphabet and keeps empty values last", () => {
    const rows = ["Zebra", "Çınar", null, "Cem", "şahin", "Isparta", "İzmir", "Oya", "Öz"].map(
      (value, index) => ({ id: String(index + 1), fields: { City: value } }),
    );
    const order = (direction: "asc" | "desc") =>
      sortRecords(rows, { field: "City", order: direction }).map((row) => row.fields.City);
    const ascending = ["Cem", "Çınar", "Isparta", "İzmir", "Oya", "Öz", "şahin", "Zebra"];
    expect(order("asc")).toEqual([...ascending, null]);
    expect(order("desc")).toEqual([...ascending.reverse(), null]);
  });
});

describe("days of the reader's time zone", () => {
  const fields = new Map<string, FieldDefinition>(
    (
      [
        ["Start_DateTime", "datetime"],
        ["End_DateTime", "datetime"],
        ["Closing_Date", "date"],
        ["All_day", "boolean"],
      ] as const
    ).map(([apiName, dataType]) => [
      apiName,
      {
        apiName,
        label: apiName,
        dataType,
        required: false,
        readOnly: false,
        massUpdate: false,
        unique: false,
        views: { view: true, create: true, edit: true, quickCreate: false },
      },
    ]),
  );
  const holds = (
    values: Record<string, FieldValue>,
    criterion: Criteria,
    now: string,
    timeZone: string,
  ) => {
    validateCriteria(criterion, fields);
    return matches(
      { id: "1", fields: values },
      criterion,
      { userId: "u", now: new Date(now), timeZone },
      fields,
    );
  };
  const today = (field: string): Criteria => ({
    field,
    comparator: "equal",
    value: { token: "TODAY" },
  });

  it.each([
    // 00:30 on 2 June in Istanbul is still 1 June in UTC.
    ["Europe/Istanbul", "2026-06-01T21:30:00Z", "2026-06-02T10:00:00Z", true],
    ["Europe/Istanbul", "2026-06-01T20:30:00Z", "2026-06-02T10:00:00Z", false],
    // 22:15 on 1 January in New York is already 2 January in UTC.
    ["America/New_York", "2026-01-02T03:15:00Z", "2026-01-01T17:00:00Z", true],
    ["America/New_York", "2026-01-02T05:15:00Z", "2026-01-01T17:00:00Z", false],
    // The 25-hour day: 23:30 EST belongs to it.
    ["America/New_York", "2026-11-02T04:30:00Z", "2026-11-01T16:00:00Z", true],
  ])("today in %s: %s seen at %s", (zone, start, now, expected) => {
    expect(holds({ Start_DateTime: start }, today("Start_DateTime"), now, zone)).toBe(expected);
  });

  it("compares a date field with today's date in the zone", () => {
    const now = "2026-06-01T21:30:00Z";
    const deal = { Closing_Date: "2026-06-02" };
    expect(holds(deal, today("Closing_Date"), now, "Europe/Istanbul")).toBe(true);
    expect(holds(deal, today("Closing_Date"), now, "America/New_York")).toBe(false);
  });

  it("filters a date-time by the zone's day: on, not on, before, after and between", () => {
    const row = { Start_DateTime: "2026-06-01T21:30:00Z" };
    const check = (comparator: Comparator, value: string | string[]) =>
      holds(
        row,
        { field: "Start_DateTime", comparator, value },
        "2026-06-10T10:00:00Z",
        "Europe/Istanbul",
      );
    expect(check("equal", "2026-06-02")).toBe(true);
    expect(check("equal", "2026-06-01")).toBe(false);
    expect(check("not_equal", "2026-06-01")).toBe(true);
    expect(check("less_than", "2026-06-02")).toBe(false);
    expect(check("greater_than", "2026-06-01")).toBe(true);
    expect(check("between", ["2026-06-02", "2026-06-03"])).toBe(true);
    expect(check("between", ["2026-05-01", "2026-06-01"])).toBe(false);
  });

  it("keeps an all-day event on its day in every zone and lets it last until that day ends", () => {
    const event = {
      All_day: true,
      Start_DateTime: "2026-06-02T00:00:00.000Z",
      End_DateTime: "2026-06-02T23:59:59.000Z",
    };
    for (const zone of ["Europe/Istanbul", "America/New_York", "UTC"]) {
      expect(holds(event, today("Start_DateTime"), "2026-06-02T15:00:00Z", zone)).toBe(true);
      expect(holds(event, today("End_DateTime"), "2026-06-02T15:00:00Z", zone)).toBe(true);
    }
    const over: Criteria = {
      field: "End_DateTime",
      comparator: "less_than",
      value: { token: "CURRENTTIME" },
    };
    // 23:00 on 2 June in New York.
    expect(holds(event, over, "2026-06-03T03:00:00Z", "America/New_York")).toBe(false);
    expect(holds(event, over, "2026-06-03T04:00:01Z", "America/New_York")).toBe(true);
  });
});

it("a stage category matches every stage of that category", () => {
  const fields = new Map(dealsMetadata.fields.map((field) => [field.apiName, field]));
  const hits = (name: string) =>
    ["Qualification", "Id. Decision Makers", "Closed Won", "Closed Lost", null].filter((stage) =>
      matches(
        record("Stage", stage),
        { field: "Stage", comparator: "equal", value: { token: "CATEGORY", name } },
        runtime,
        fields,
      ),
    );
  expect(hits("Open")).toEqual(["Qualification", "Id. Decision Makers"]);
  expect(hits("Closed Won")).toEqual(["Closed Won"]);
  expect(hits("Closed Lost")).toEqual(["Closed Lost"]);
});

describe("fiscal periods", () => {
  const fiscalYear = { kind: "standard", startMonth: 4, yearName: "end" } as const;
  const inside = (name: string, day: string, runtimeOf: object = { fiscalYear }) =>
    matches(
      record("Created_Time", `${day}T12:00:00.000Z`),
      {
        field: "Created_Time",
        comparator: "equal",
        value: { token: "PERIOD", name: name as "CURRENT_FY" },
      },
      { ...runtime, ...runtimeOf },
    );
  it.each([
    ["CURRENT_FY", "2025-04-01", "2026-03-31"],
    ["PREVIOUS_FY", "2024-04-01", "2025-03-31"],
    ["NEXT_FY", "2026-04-01", "2027-03-31"],
    ["CURRENT_FQ", "2026-01-01", "2026-03-31"],
    ["PREVIOUS_FQ", "2025-10-01", "2025-12-31"],
    ["NEXT_FQ", "2026-04-01", "2026-06-30"],
  ])("%s covers %s to %s", (name, from, to) => {
    const beside = (day: string, by: number) =>
      new Date(Date.parse(day) + by * 86_400_000).toISOString().slice(0, 10);
    expect([beside(from, -1), from, to, beside(to, 1)].map((day) => inside(name, day))).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });
  it("is the calendar year until one is chosen", () => {
    expect(inside("CURRENT_FY", "2026-01-01", {})).toBe(true);
    expect(inside("CURRENT_FY", "2025-12-31", {})).toBe(false);
  });
});

describe("rolling windows", () => {
  const fields = new Map(
    [
      { apiName: "At", dataType: "datetime" },
      { apiName: "Day", dataType: "date" },
    ].map((field) => [field.apiName, field as FieldDefinition]),
  );
  const within = (
    field: string,
    direction: "last" | "next",
    count: number,
    unit: "hours" | "days" | "weeks",
    comparator: Comparator = "equal",
  ): Criteria => ({ field, comparator, value: { token: "WITHIN", direction, count, unit } });
  // Two in the morning of 6 January in Istanbul.
  const night = {
    ...runtime,
    now: new Date("2026-01-05T23:00:00.000Z"),
    timeZone: "Europe/Istanbul",
  };

  it.each([
    ["last", 3, "hours", "2026-01-05T20:00:00.000Z", true],
    ["last", 3, "hours", "2026-01-05T19:59:59.000Z", false],
    ["last", 3, "hours", "2026-01-05T23:00:01.000Z", false],
    ["next", 2, "weeks", "2026-01-19T23:00:00.000Z", true],
    ["next", 2, "weeks", "2026-01-19T23:00:01.000Z", false],
  ] as const)("compares instants: %s %i %s of %s is %s", (direction, count, unit, at, inside) => {
    const criteria = within("At", direction, count, unit);
    expect(matches(record("At", at), criteria, night, fields)).toBe(inside);
    expect(
      matches(
        record("At", at),
        { ...criteria, comparator: "not_equal" } as Criteria,
        night,
        fields,
      ),
    ).toBe(!inside);
  });
  it("counts whole days of the reader for a date", () => {
    const days = (direction: "last" | "next") =>
      ["2026-01-04", "2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"].filter((day) =>
        matches(record("Day", day), within("Day", direction, 1, "days"), night, fields),
      );
    expect(days("last")).toEqual(["2026-01-05", "2026-01-06"]);
    expect(days("next")).toEqual(["2026-01-06", "2026-01-07"]);
  });
  it("has no hours on a date and no other comparator", () => {
    validateCriteria(within("At", "last", 1, "hours"), fields);
    for (const wrong of [
      within("Day", "last", 1, "hours"),
      within("At", "last", 0, "days"),
      within("At", "last", 1, "days", "less_than"),
    ])
      expect(() => validateCriteria(wrong, fields)).toThrow(ValidationError);
  });
});
