import { randomUUID } from "node:crypto";
import { ValidationError } from "@crm/core/errors";
import type {
  Comparator,
  Criteria,
  CriteriaPeriod,
  CriteriaToken,
  CriteriaValue,
  FieldDataType,
  FieldDefinition,
  ListView,
  ModuleMetadata,
  RecordData,
} from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { busyError } from "@crm/core/records/heavy-reads";
import { describe, expect, it } from "vitest";
import {
  decodeCriteria,
  decodeCurrency,
  decodeField,
  decodeInput,
  decodeList,
  decodeModule,
  decodeRecord,
  decodeView,
  encodeCriteria,
  encodeCurrency,
  encodeField,
  encodeInfo,
  encodeInput,
  encodeLayout,
  encodeModule,
  encodeRecord,
  encodeView,
  MAX_CRITERIA_GROUP_SIZE,
  MAX_CRITERIA_NODES,
} from "./codec";
import { decodeError, encodeError, retryHeaders } from "./errors";

const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const field = (apiName: string, dataType: FieldDataType): FieldDefinition => ({
  apiName,
  label: apiName,
  dataType,
  required: false,
  readOnly: false,
  massUpdate: false,
  unique: false,
  views: { view: true, create: false, edit: true, quickCreate: false },
  ...(dataType === "lookup" ? { lookup: { module: "Accounts" } } : {}),
});
const values = {
  text: "Example",
  textarea: "Line one\nLine two",
  email: "example@example.test",
  phone: "+10000000000",
  website: "https://example.test",
  picklist: "Option",
  integer: 12,
  currency: 25.5,
  boolean: false,
  date: "2026-02-28",
  datetime: "2026-01-01T00:00:00.000Z",
  double: 0.125,
  bigint: "99999999999999999999",
  lookup: { module: "Accounts", id: "lookup-id" },
  ownerlookup: "member-id",
  profileimage: "image-reference",
  multi_module_lookup: { module: "Contacts", id: "related-id" },
} as const;
const metadata: ModuleMetadata = {
  apiName: "Leads",
  singularLabel: "Lead",
  pluralLabel: "Leads",
  businessCardFields: ["ownerlookup", "email", "phone"],
  fields: [
    field("id", "bigint"),
    ...Object.keys(values).map((type) => field(type, type as FieldDataType)),
  ],
  layout: [
    {
      label: "Information",
      columnCount: 2,
      fields: Object.keys(values),
      columns: [Object.keys(values), []],
    },
  ],
};
const members = [{ userId: "member-id", name: "Example Member", email: "member@example.test" }];
const tokens: { port: CriteriaToken; wire: unknown }[] = [
  { port: { token: "CURRENTUSER" }, wire: { name: `\${CURRENTUSER}` } },
  { port: { token: "TODAY" }, wire: `\${TODAY}` },
  { port: { token: "AGEINDAYS", offset: 31 }, wire: `\${AGEINDAYS}+31` },
  { port: { token: "CATEGORY", name: "Junk" }, wire: `\${CATEGORY.Junk}` },
];

// Root plus 20 child groups; leaves fill each group up to the sibling limit.
function criteriaTree(nodes: number) {
  let leaves = nodes - 21;
  return {
    group_operator: "AND",
    group: Array.from({ length: 20 }, () => {
      const size = Math.min(leaves, MAX_CRITERIA_GROUP_SIZE);
      leaves -= size;
      return {
        group_operator: "OR",
        group: Array.from({ length: size }, () => ({
          field: { api_name: "Converted__s" },
          comparator: "equal",
          value: false,
        })),
      };
    }),
  };
}

describe("wire codec", () => {
  it("round-trips an imported profile image and a legacy image reference", () => {
    const uploaded = {
      id: `file-${randomUUID()}`,
      name: "portrait.png",
      type: "image/png",
      size: 128,
    };
    for (const value of [[uploaded], values.profileimage]) {
      const record: RecordData = { id: "row-id", fields: { id: "row-id", profileimage: value } };
      expect(decodeRecord(json(encodeRecord(record, metadata)), metadata)).toEqual(record);
    }
  });

  it("bounds criteria value arrays without changing accepted values", () => {
    const value = Array.from({ length: MAX_CRITERIA_GROUP_SIZE }, (_, i) => `Value ${i}`);
    const leaf = { field: { api_name: "Company" }, comparator: "equal", value };
    expect(decodeCriteria(leaf)).toEqual({ field: "Company", comparator: "equal", value });
    expect(() => decodeCriteria({ ...leaf, value: [...value, "extra"] })).toThrow(
      expect.objectContaining({ fieldErrors: { filters: expect.any(Array) } }),
    );
  });
  it("shares a total node budget across sibling groups and resets it per decode", () => {
    const boundary = criteriaTree(MAX_CRITERIA_NODES);
    expect(encodeCriteria(decodeCriteria(boundary))).toEqual(boundary);
    expect(() => decodeCriteria(criteriaTree(MAX_CRITERIA_NODES + 1))).toThrow(
      expect.objectContaining({ fieldErrors: { filters: expect.any(Array) } }),
    );
    expect(encodeCriteria(decodeCriteria(boundary))).toEqual(boundary);
  });

  it.each(["equal", "contains", "not_contains", "less_equal"] as const)(
    "preserves comparator %s and each token through JSON",
    (comparator) => {
      for (const { port, wire } of tokens) {
        const leaf: Criteria = { field: "Example", comparator, value: port };
        expect(encodeCriteria(leaf)).toEqual({
          field: { api_name: "Example" },
          comparator,
          value: wire,
        });
        expect(decodeCriteria(json(encodeCriteria(leaf)))).toEqual(leaf);
      }
      const plain: Criteria = { field: "Example", comparator, value: "literal" };
      expect(decodeCriteria(json(encodeCriteria(plain)))).toEqual(plain);
    },
  );
  it.each([0, 1, 31, 1e21])("round-trips AGEINDAYS offset %s", (offset) => {
    const leaf: Criteria = {
      field: "Created_Time",
      comparator: "less_equal",
      value: { token: "AGEINDAYS", offset },
    };
    expect(encodeCriteria(leaf)).toMatchObject({
      value: `\${AGEINDAYS}${offset < 0 ? "" : "+"}${offset}`,
    });
    expect(decodeCriteria(json(encodeCriteria(leaf)))).toEqual(leaf);
  });
  it.each([
    `\${CURRENTUSER}`,
    `prefix \${TODAY}`,
    `\${TODAY} suffix`,
    `\${TODAY}\n`,
    `\${AGEINDAYS}`,
    `\${AGEINDAYS}+31suffix`,
    `\${AGEINDAYS}+31\n`,
    `\${CATEGORY.}`,
    `\${CATEGORY.Junk}\n`,
    `\${CATEGORY.Junk}suffix`,
  ])("retains a non-token string %j", (value) => {
    const leaf: Criteria = { field: "text", comparator: "equal", value };
    expect(decodeCriteria(json(encodeCriteria(leaf)))).toEqual(leaf);
  });
  it.each([
    "not_equal",
    "starts_with",
    "ends_with",
    "is_empty",
    "is_not_empty",
    "less_than",
    "greater_than",
    "greater_equal",
    "between",
    "not_between",
  ] as const)("round-trips panel comparator %s in a nested group", (comparator) => {
    const criteria: Criteria = {
      groupOperator: "and",
      group: [
        {
          groupOperator: "and",
          group: [
            {
              field: "Example",
              comparator,
              value:
                comparator === "between" || comparator === "not_between"
                  ? [10, 20]
                  : comparator === "is_empty" || comparator === "is_not_empty"
                    ? null
                    : "x",
            },
          ],
        },
      ],
    };
    expect(decodeCriteria(json(encodeCriteria(criteria)))).toEqual(criteria);
    expect(encodeCriteria(criteria)).toMatchObject({
      group_operator: "AND",
      group: [{ group_operator: "AND", group: [{ comparator }] }],
    });
  });
  it.each([
    "TOMORROW",
    "YESTERDAY",
    "TILL_YESTERDAY",
    "STARTING_TOMORROW",
    "THIS_WEEK",
    "PREVIOUS_WEEK",
    "THIS_MONTH",
    "PREVIOUS_MONTH",
    "THIS_YEAR",
    "PREVIOUS_YEAR",
    "NEXT_YEAR",
    "CURRENT_FY",
    "NEXT_FQ",
  ] as const)("round-trips panel period %s with exact token spelling", (name: CriteriaPeriod) => {
    const criteria: Criteria = {
      field: "Created_Time",
      comparator: "equal",
      value: { token: "PERIOD", name },
    };
    expect(encodeCriteria(criteria)).toEqual({
      field: { api_name: "Created_Time" },
      comparator: "equal",
      value: `\${PERIOD.${name}}`,
    });
    expect(decodeCriteria(json(encodeCriteria(criteria)))).toEqual(criteria);
  });
  it.each([0, 1, 31, 1e21])("round-trips DUEINDAYS offset %s", (offset) => {
    const criteria: Criteria = {
      field: "Created_Time",
      comparator: "less_equal",
      value: { token: "DUEINDAYS", offset },
    };
    expect(encodeCriteria(criteria)).toEqual({
      field: { api_name: "Created_Time" },
      comparator: "less_equal",
      value: `\${DUEINDAYS}+${offset}`,
    });
    expect(decodeCriteria(json(encodeCriteria(criteria)))).toEqual(criteria);
  });
  it.each([
    {
      token: "AGEINDAYS" as const,
      offset: 2,
      unit: "weeks" as const,
      wire: `\${AGEINWEEKS}+2`,
      comparator: "less_equal" as const,
    },
    {
      token: "AGEINDAYS" as const,
      offset: 3,
      unit: "months" as const,
      wire: `\${AGEINMONTHS}+3`,
      comparator: "less_equal" as const,
    },
    {
      token: "DUEINDAYS" as const,
      offset: 4,
      unit: "weeks" as const,
      wire: `\${DUEINWEEKS}+4`,
      comparator: "less_equal" as const,
    },
    {
      token: "DUEINDAYS" as const,
      offset: 5,
      unit: "months" as const,
      wire: `\${DUEINMONTHS}+5`,
      comparator: "less_equal" as const,
    },
    {
      token: "RELATIVE" as const,
      direction: "previous" as const,
      count: 2,
      unit: "days" as const,
      wire: `\${PREVIOUS.DAYS}+2`,
      comparator: "equal" as const,
    },
    {
      token: "RELATIVE" as const,
      direction: "previous" as const,
      count: 2,
      unit: "weeks" as const,
      wire: `\${PREVIOUS.WEEKS}+2`,
      comparator: "equal" as const,
    },
    {
      token: "RELATIVE" as const,
      direction: "previous" as const,
      count: 2,
      unit: "months" as const,
      wire: `\${PREVIOUS.MONTHS}+2`,
      comparator: "equal" as const,
    },
    {
      token: "RELATIVE" as const,
      direction: "next" as const,
      count: 1,
      unit: "days" as const,
      wire: `\${NEXT.DAYS}+1`,
      comparator: "equal" as const,
    },
    {
      token: "RELATIVE" as const,
      direction: "next" as const,
      count: 1,
      unit: "weeks" as const,
      wire: `\${NEXT.WEEKS}+1`,
      comparator: "equal" as const,
    },
    {
      token: "RELATIVE" as const,
      direction: "next" as const,
      count: 2,
      unit: "months" as const,
      wire: `\${NEXT.MONTHS}+2`,
      comparator: "equal" as const,
    },
  ])("round-trips interim datetime token %j", (entry) => {
    const value: CriteriaValue =
      entry.token === "RELATIVE"
        ? {
            token: "RELATIVE",
            direction: entry.direction,
            count: entry.count,
            unit: entry.unit,
          }
        : { token: entry.token, offset: entry.offset, unit: entry.unit };
    const criteria: Criteria = { field: "Created_Time", comparator: entry.comparator, value };
    expect(encodeCriteria(criteria)).toMatchObject({ value: entry.wire });
    expect(decodeCriteria(json(encodeCriteria(criteria)))).toEqual(criteria);
  });
  it.each([
    `\${PREVIOUS.DAYS}+0`,
    `\${NEXT.MONTHS}+1.5`,
    `\${AGEINWEEKS}+1suffix`,
    `\${PREVIOUS.YEARS}+1`,
    `\${NEXT.DAYS}`,
  ])("rejects malformed interim datetime wire token %j", (value) => {
    expect(() =>
      decodeCriteria({ field: { api_name: "Created_Time" }, comparator: "equal", value }),
    ).toThrow(ValidationError);
  });
  it("round-trips calendar date strings unchanged", () => {
    const criteria: Criteria = {
      field: "Created_Time",
      comparator: "between",
      value: ["2026-01-04", "2026-01-05"],
    };
    expect(decodeCriteria(json(encodeCriteria(criteria)))).toEqual(criteria);
  });
  it.each([
    `\${UNKNOWN}`,
    `\${PERIOD.CURRENT_FISCAL}`,
    `\${DUEINDAYS}-1`,
    `\${DUEINDAYS}+0.5`,
    { token: "UNKNOWN" },
    { name: `\${UNKNOWN}` },
  ])("rejects unknown or invalid wire token %j with filters key", (value) => {
    expect(() =>
      decodeCriteria({ field: { api_name: "Created_Time" }, comparator: "equal", value }),
    ).toThrow(ValidationError);
    try {
      decodeCriteria({ field: { api_name: "Created_Time" }, comparator: "equal", value });
    } catch (error) {
      expect(error).toMatchObject({ fieldErrors: { filters: expect.any(Array) } });
    }
  });
  it("rejects unknown comparators and domain tokens on encode and decode", () => {
    const criteria = { field: "Company", comparator: "unknown" as Comparator, value: "x" };
    expect(() => encodeCriteria(criteria)).toThrow(ValidationError);
    expect(() =>
      decodeCriteria({ field: { api_name: "Company" }, comparator: "unknown", value: "x" }),
    ).toThrow(ValidationError);
    expect(() =>
      encodeCriteria({
        ...criteria,
        comparator: "equal",
        value: { token: "UNKNOWN" } as unknown as CriteriaToken,
      }),
    ).toThrow(ValidationError);
    for (const token of ["AGEINDAYS", "DUEINDAYS"] as const)
      for (const offset of [-1, 0.5, NaN, Infinity])
        expect(() =>
          encodeCriteria({
            field: "Created_Time",
            comparator: "less_equal",
            value: { token, offset },
          }),
        ).toThrow(ValidationError);
    expect(() =>
      encodeCriteria({
        field: "Created_Time",
        comparator: "equal",
        value: { token: "RELATIVE", direction: "previous", count: 0, unit: "days" },
      }),
    ).toThrow(ValidationError);
    expect(() =>
      encodeCriteria({
        field: "Created_Time",
        comparator: "equal",
        value: { token: "AGEINDAYS", offset: 1, unit: "years" as "days" },
      }),
    ).toThrow(ValidationError);
  });
  it("decodes exact literal token strings as tokens and preserves category spaces", () => {
    for (const { port, wire } of tokens.filter(({ wire }) => typeof wire === "string"))
      expect(
        decodeCriteria({ field: { api_name: "Example" }, comparator: "equal", value: wire }),
      ).toEqual({ field: "Example", comparator: "equal", value: port });
    const leaf: Criteria = {
      field: "Lead_Status",
      comparator: "equal",
      value: { token: "CATEGORY", name: "Not Qualified" },
    };
    expect(decodeCriteria(json(encodeCriteria(leaf)))).toEqual(leaf);
    expect(() =>
      decodeCriteria({
        field: { api_name: "Owner" },
        comparator: "equal",
        value: { name: `\${CURRENTUSER}`, extra: true },
      }),
    ).toThrow(ValidationError);
  });
  it("rejects invalid group_operator values with the filters key", () => {
    const validGroup = {
      group_operator: "AND",
      group: [{ field: { api_name: "Example" }, comparator: "equal", value: "x" }],
    };
    for (const group_operator of ["and", "Or", "XOR", undefined]) {
      try {
        decodeCriteria({ ...validGroup, group_operator });
        expect.fail("Expected a validation failure");
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationError);
        expect(encodeError(error)).toMatchObject({
          status: 400,
          body: { details: { fields: { filters: expect.any(Array) } } },
        });
      }
    }
    try {
      decodeCriteria({ group: validGroup.group });
      expect.fail("Expected a validation failure");
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationError);
      expect(encodeError(error)).toMatchObject({
        status: 400,
        body: { details: { fields: { filters: expect.any(Array) } } },
      });
    }
  });
  it("asks to try again later when there is too much to do", () => {
    const timeout = new Error("timeout exceeded when trying to connect");
    for (const error of [busyError(), new Error("Failed query", { cause: timeout })]) {
      const { status, body } = encodeError(error);
      expect([status, body.code]).toEqual([503, "busy"]);
      expect(retryHeaders(body)).toEqual({ "Retry-After": "10" });
      expect(decodeError(status, body)).toMatchObject({ code: "busy" });
    }
    const { status, body } = encodeError(new Error("broken"));
    expect([status, retryHeaders(body)]).toEqual([500, {}]);
  });
  it("rejects unknown comparators with the filters key in both directions", () => {
    const leaf = { field: "Example", comparator: "unknown", value: "literal" };
    for (const encode of [
      () => encodeCriteria(leaf as Criteria),
      () => decodeCriteria({ ...leaf, field: { api_name: "Example" } }),
    ]) {
      try {
        encode();
        expect.fail("Expected a validation failure");
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationError);
        expect(encodeError(error)).toMatchObject({
          status: 400,
          body: { details: { fields: { filters: expect.any(Array) } } },
        });
      }
    }
  });
  it("round-trips all fourteen fixture view definitions through JSON", async () => {
    const service = createFixtureRecordService({
      orgId: randomUUID(),
      orgSlug: "codec-test",
      orgName: "Codec Test",
      userId: "codec-user",
      role: "admin",
    });
    const views = await service.listViews("Leads");
    expect(views).toHaveLength(14);
    for (const view of views) expect(decodeView(json(encodeView(view)))).toEqual(view);
  });
  it.each(Object.entries(values))(
    "round-trips %s write inputs and null through JSON",
    (type, value) => {
      for (const candidate of [value, null]) {
        const input = { [type]: candidate };
        expect(decodeInput(json(encodeInput(input, metadata)), metadata)).toEqual(input);
      }
    },
  );
  it("encodes owner and lookup write inputs as IDs without display properties", () => {
    expect(
      encodeInput(
        { ownerlookup: "member-id", lookup: { module: "Accounts", id: "lookup-id" } },
        metadata,
      ),
    ).toEqual({
      ownerlookup: { id: "member-id" },
      lookup: { id: "lookup-id" },
    });
    expect(encodeInput({}, metadata)).toEqual({});
    expect(() => encodeInput({ Unknown_Field: "value" }, metadata)).toThrow(ValidationError);
  });
  it("reports unknown record and layout fields as internal server errors", () => {
    for (const encode of [
      () => encodeRecord({ id: "row-id", fields: { Unknown_Field: "value" } }, metadata),
      () =>
        encodeLayout({
          ...metadata,
          layout: [
            {
              label: "Broken",
              columnCount: 1,
              fields: ["Unknown_Field"],
              columns: [["Unknown_Field"]],
            },
          ],
        }),
    ]) {
      try {
        encode();
        expect.fail("Expected an internal error");
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(ValidationError);
        expect(encodeError(error)).toMatchObject({
          status: 500,
          body: { code: "INTERNAL_ERROR", details: {}, status: "error" },
        });
      }
    }
  });
  it.each(Object.entries(values))("round-trips %s values and null through JSON", (type, value) => {
    for (const candidate of [value, null]) {
      const row: RecordData = { id: "row-id", fields: { id: "row-id", [type]: candidate } };
      expect(decodeRecord(json(encodeRecord(row, metadata, members)), metadata)).toEqual(row);
    }
  });
  it("uses the observed owner keys and does not fabricate unresolved names", () => {
    expect(
      encodeRecord(
        {
          id: "row-id",
          fields: { ownerlookup: "member-id", lookup: { module: "Accounts", id: "lookup-id" } },
        },
        metadata,
        members,
      ),
    ).toEqual({
      id: "row-id",
      ownerlookup: { id: "member-id", name: "Example Member", email: "member@example.test" },
      lookup: { id: "lookup-id" },
    });
    expect(
      encodeRecord({ id: "row-id", fields: { ownerlookup: "missing-member" } }, metadata, members),
    ).toEqual({ id: "row-id", ownerlookup: { id: "missing-member" } });
  });
  it("round-trips every combination of surface flags through JSON", () => {
    for (let bits = 0; bits < 16; bits++) {
      const views = {
        view: !!(bits & 1),
        create: !!(bits & 2),
        edit: !!(bits & 4),
        quickCreate: !!(bits & 8),
      };
      const definition = { ...field("Example", "text"), views };
      expect(encodeField(definition).view_type).toEqual({
        view: views.view,
        create: views.create,
        edit: views.edit,
        quick_create: views.quickCreate,
      });
      expect(decodeField(json(encodeField(definition)))).toEqual(definition);
    }
  });
  it("round-trips the actual Owner write shape without display properties", async () => {
    const service = createFixtureRecordService({
      orgId: randomUUID(),
      orgSlug: "owner-codec",
      orgName: "Owner Codec",
      userId: "actor",
      role: "admin",
    });
    const module = await service.getModule("Leads");
    expect(encodeInput({ Owner: "actor" }, module)).toEqual({ Owner: { id: "actor" } });
    expect(decodeInput(json(encodeInput({ Owner: "actor" }, module)), module)).toEqual({
      Owner: "actor",
    });
    expect(encodeInput({}, module)).toEqual({});
    expect(() => encodeInput({ Owner: { module: "Contacts", id: "actor" } }, module)).toThrow(
      ValidationError,
    );
  });
  it("round-trips metadata, layout ordering and optional field attributes", () => {
    const module: ModuleMetadata = {
      ...metadata,
      fields: [
        ...metadata.fields,
        {
          ...field("Choice", "picklist"),
          maxLength: 20,
          required: true,
          readOnly: true,
          unique: true,
          picklist: [{ displayValue: "Shown", storedValue: "Stored" }],
          globalSet: "Region",
          alphabetical: true,
          lookup: { module: "Contacts" },
        },
      ],
    };
    expect(
      decodeModule(
        json(encodeModule(module)),
        json(module.fields.map(encodeField)),
        json(encodeLayout(module)),
      ),
    ).toEqual(module);
    expect(encodeModule(module)).toEqual({
      api_name: "Leads",
      singular_label: "Lead",
      plural_label: "Leads",
      business_card_fields: [
        { api_name: "ownerlookup" },
        { api_name: "email" },
        { api_name: "phone" },
      ],
    });
    const customized = {
      ...module,
      layout: module.layout.map((section) => ({ ...section, id: "custom-section" })),
    };
    expect(
      decodeModule(
        json(encodeModule(customized)),
        json(customized.fields.map(encodeField)),
        json(encodeLayout(customized)),
      ).layout,
    ).toEqual(customized.layout);
    const arranged = { ...module, layoutArranged: true as const };
    expect(
      decodeModule(
        json(encodeModule(arranged)),
        json(module.fields.map(encodeField)),
        json(encodeLayout(arranged)),
      ),
    ).toEqual(arranged);
    const hiddenCard = { ...module, businessCard: { shown: false } };
    expect(
      decodeModule(
        json(encodeModule(hiddenCard)),
        json(module.fields.map(encodeField)),
        json(encodeLayout(module)),
      ),
    ).toEqual(hiddenCard);
    expect(encodeLayout(module).sections[0]).toMatchObject({
      display_label: "Information",
      column_count: 2,
      columns: [Object.keys(values), []],
    });
    expect(encodeField(module.fields.at(-1) as FieldDefinition)).toEqual({
      id: "field:Choice",
      custom_field: false,
      api_name: "Choice",
      field_label: "Choice",
      data_type: "picklist",
      system_mandatory: true,
      read_only: true,
      mass_update: false,
      unique: { enforced: true },
      view_type: { view: true, create: false, edit: true, quick_create: false },
      length: 20,
      pick_list_values: [{ display_value: "Shown", actual_value: "Stored" }],
      global_picklist: { api_name: "Region", id: "Region" },
      pick_list_values_sorted_lexically: true,
      lookup: { module: { api_name: "Contacts" } },
    });
  });
  it("keeps the mark of a custom field and drops its identity when decoding", () => {
    const definition = field("Custom_Text", "text");
    const encoded = encodeField({ ...definition, id: "local-custom-id", custom: true });
    expect(encoded).toMatchObject({ id: "local-custom-id", custom_field: true });
    expect(decodeField(encoded)).toEqual({ ...definition, custom: true });
  });
  it("round-trips a selected view, nested groups, arrays, nulls and sort", () => {
    const view: ListView = {
      id: "view-id",
      name: "Example View",
      systemDefined: false,
      isDefault: true,
      columns: ["text", "boolean"],
      criteria: {
        groupOperator: "and",
        group: [
          { field: "boolean", comparator: "equal", value: false },
          {
            groupOperator: "or",
            group: [{ field: "text", comparator: "equal", value: ["A", null] }],
          },
        ],
      },
      sort: { field: "text", order: "asc" },
    };
    expect(decodeView(json(encodeView(view)))).toEqual(view);
    expect(encodeView(view)).toEqual({
      id: "view-id",
      name: "Example View",
      system_defined: false,
      default: true,
      fields: [{ api_name: "text" }, { api_name: "boolean" }],
      criteria: {
        group_operator: "AND",
        group: [
          { field: { api_name: "boolean" }, comparator: "equal", value: false },
          {
            group_operator: "OR",
            group: [{ field: { api_name: "text" }, comparator: "equal", value: ["A", null] }],
          },
        ],
      },
      sort_by: "text",
      sort_order: "asc",
    });
    expect(decodeView(json(encodeView({ ...view, criteria: null, sort: null })))).toEqual({
      ...view,
      criteria: null,
      sort: null,
    });
    const leaf = { field: "boolean", comparator: "equal" as const, value: true };
    expect(decodeCriteria(json(encodeCriteria(leaf)))).toEqual(leaf);
  });
  it("round-trips page info with observed keys and page count", () => {
    const result = {
      records: [{ id: "row-id", fields: { id: "row-id", boolean: true } }],
      page: 2,
      perPage: 10,
      moreRecords: true,
      sort: { field: "boolean", order: "asc" as const },
    };
    const info = encodeInfo(result, 1);
    expect(info).toEqual({
      page: 2,
      per_page: 10,
      count: 1,
      more_records: true,
      sort_by: "boolean",
      sort_order: "asc",
    });
    expect(
      decodeList(
        json(result.records.map((row) => encodeRecord(row, metadata))),
        json(info),
        metadata,
      ),
    ).toEqual(result);
    expect(encodeInfo({ ...result, sort: { field: "id", order: "desc" } }, 1)).toMatchObject({
      sort_by: "id",
      sort_order: "desc",
    });
  });
});

it("carries what the reader may do with one record, and nothing unknown", () => {
  const metadata = {
    apiName: "Leads",
    fields: [{ apiName: "id", dataType: "text", views: {} }],
  } as never;
  const row = { id: "1", fields: { id: "1" }, $access: "read" as const };
  expect(encodeRecord(row, metadata)).toEqual({ id: "1", $access: "read" });
  expect(decodeRecord({ id: "1", $access: "read" }, metadata)).toEqual(row);
  expect(decodeRecord({ id: "1", $access: "all" }, metadata)).toEqual({
    id: "1",
    fields: { id: "1" },
  });
});

describe("currency codec", () => {
  const currency = { isoCode: "TRY", symbol: "TL", name: "Turkish Lira - TRY", prefixSymbol: true };
  const wire = { iso_code: "TRY", symbol: "TL", name: "Turkish Lira - TRY", prefix_symbol: true };
  it("round trips the configured symbol and both prefix positions", () => {
    expect(encodeCurrency(currency)).toEqual(wire);
    expect(decodeCurrency(wire)).toEqual(currency);
    expect(decodeCurrency(encodeCurrency({ ...currency, prefixSymbol: false }))).toEqual({
      ...currency,
      prefixSymbol: false,
    });
  });
  it.each(["iso_code", "symbol", "name", "prefix_symbol"])("rejects missing %s", (key) => {
    const value: Record<string, unknown> = { ...wire };
    delete value[key];
    expect(() => decodeCurrency(value)).toThrow(ValidationError);
  });
  it.each([
    null,
    {},
    { ...wire, extra: true },
    { ...wire, iso_code: "try" },
    { ...wire, symbol: "" },
    { ...wire, prefix_symbol: "true" },
  ])("rejects malformed or unknown fields: %j", (value) => {
    expect(() => decodeCurrency(value)).toThrow(ValidationError);
  });
});

describe("named reference wire contract", () => {
  it("round-trips named lookup and connected references", () => {
    const input = {
      lookup: { module: "Accounts", id: "account", name: "Account Name" },
      multi_module_lookup: { module: "Contacts", id: "contact", name: "Contact Name" },
    };
    const wire = encodeInput(input, metadata);
    expect(wire.lookup).toEqual({ id: "account", name: "Account Name" });
    expect(decodeInput(json(wire), metadata)).toEqual(input);
  });
  it("rejects wrong lookup modules, strings and non-string names", () => {
    expect(() => encodeInput({ lookup: { module: "Contacts", id: "contact" } }, metadata)).toThrow(
      ValidationError,
    );
    expect(() => encodeInput({ lookup: "account" }, metadata)).toThrow(ValidationError);
    expect(() => decodeInput({ lookup: { id: "account", name: 42 } }, metadata)).toThrow(
      ValidationError,
    );
  });
  it("carries a rollup summary with its conditions", () => {
    const definition: FieldDefinition = {
      ...{ apiName: "Won", label: "Won", dataType: "currency", decimalPlaces: 2 },
      ...{ required: false, readOnly: true, massUpdate: false, unique: false },
      views: { view: true, create: true, edit: true, quickCreate: false },
      rollup: {
        ...{ module: "Deals", field: "Account_Name", function: "sum", aggregate: "Amount" },
        criteria: { field: "Stage", comparator: "equal", value: "Closed Won" },
      },
    };
    const encoded = json(encodeField(definition));
    expect(encoded).toMatchObject({
      data_type: "rollup_summary",
      rollup_summary: { return_type: "currency", related_module: { api_name: "Deals" } },
    });
    expect(decodeField(encoded)).toEqual(definition);
  });

  it("carries a multi-select lookup, its records and the lists it makes", () => {
    const definition: FieldDefinition = {
      ...{ apiName: "Partners", label: "Partners", dataType: "multiselectlookup" },
      ...{ required: false, readOnly: false, massUpdate: false, unique: false },
      ...{ acceptsJsonArray: true, lookup: { module: "Accounts" }, relatedLabel: "Partner of" },
      views: { view: true, create: true, edit: true, quickCreate: false },
    };
    const encoded = json(encodeField(definition));
    expect(encoded).toMatchObject({
      data_type: "multiselectlookup",
      lookup: { module: { api_name: "Accounts" }, related_label: "Partner of" },
    });
    expect(decodeField(encoded)).toEqual(definition);
    const metadata: ModuleMetadata = {
      ...{ apiName: "Deals", singularLabel: "Deal", pluralLabel: "Deals" },
      ...{ businessCardFields: [], layout: [], fields: [definition] },
      linkedLists: [{ module: "Leads", field: "Interest", label: "Interested leads" }],
    };
    const wire = json(encodeModule(metadata));
    expect(decodeModule(wire, [encoded], json(encodeLayout(metadata))).linkedLists).toEqual(
      metadata.linkedLists,
    );
    const fields = { Partners: [{ module: "Accounts", id: "1", name: "Alpha" }] };
    const row = json(encodeRecord({ id: "9", fields }, metadata));
    expect(row).toEqual({ id: "9", ...fields });
    expect(decodeInput({ Partners: fields.Partners }, metadata)).toEqual(fields);
  });

  it("carries the columns and rows of a subform, and what adds them up", () => {
    const base = {
      ...{ required: false, readOnly: false, massUpdate: false, unique: false },
      views: { view: true, create: true, edit: true, quickCreate: false },
    };
    const work: FieldDefinition = {
      ...{ ...base, apiName: "Work", label: "Work", dataType: "subform", acceptsJsonArray: true },
      subform: {
        ...{ type: "standard", maxRows: 9, reorder: true, bulkAdd: "Customer", title: "Task" },
        columns: [
          { apiName: "Task", label: "Task", dataType: "text", required: true, maxLength: 20 },
          { apiName: "Share", label: "Share", dataType: "double", decimalPlaces: 1, percent: true },
          {
            ...{ apiName: "Kind", label: "Kind", dataType: "picklist", tooltip: "Which one" },
            picklist: [{ displayValue: "Development", storedValue: "dev" }],
          },
          {
            ...{ apiName: "Customer", label: "Customer", dataType: "lookup" },
            lookup: { module: "Accounts" },
          },
          {
            ...{ apiName: "Twice", label: "Twice", dataType: "double" },
            formula: { expression: "2", blank: "zero" },
          },
          {
            ...{ apiName: "Receipt", label: "Receipt", dataType: "fileupload" },
            upload: { maxFiles: 5 },
          },
        ],
      },
    };
    const photos: FieldDefinition = {
      ...{ ...base, apiName: "Photos", label: "Photos", dataType: "imageupload" },
      ...{ acceptsJsonArray: true, upload: { maxFiles: 3 } },
    };
    const fixed: FieldDefinition = {
      ...{ ...base, apiName: "Plan", label: "Plan", dataType: "subform", acceptsJsonArray: true },
      subform: {
        ...{ type: "fixed", maxRows: 1, reorder: false },
        columns: [{ apiName: "Quarter", label: "Quarter", dataType: "text", given: true }],
        rows: [{ id: "r1", values: { Quarter: "Q1" } }],
      },
    };
    const total: FieldDefinition = {
      ...{ ...base, apiName: "Total", label: "Total", dataType: "double", readOnly: true },
      rollup: {
        module: "Leads",
        field: "Work",
        subform: true,
        function: "sum",
        aggregate: "Twice",
      },
    };
    for (const definition of [work, photos, fixed, total])
      expect(decodeField(json(encodeField(definition)))).toEqual(definition);
  });

  it("publishes and round-trips date metadata", () => {
    const definition = field("Birthday", "date");
    expect(encodeField(definition).data_type).toBe("date");
    expect(decodeField(encodeField(definition))).toEqual(definition);
  });
});

describe("picklist stage metadata", () => {
  const definition = {
    ...field("Stage", "picklist"),
    picklist: [
      {
        displayValue: "Qualification",
        storedValue: "Qualification",
        stage: { probability: 10, forecastCategory: "Pipeline", category: "Open" as const },
      },
      { displayValue: "Plain", storedValue: "Plain" },
    ],
  };
  it("round-trips stages and omits stage keys on plain options", () => {
    const encoded = json(encodeField(definition));
    expect(encoded.pick_list_values?.[0]).toEqual({
      display_value: "Qualification",
      actual_value: "Qualification",
      probability: 10,
      forecast_category: { name: "Pipeline" },
      deal_category: "Open",
    });
    expect(encoded.pick_list_values?.[1]).toEqual({
      display_value: "Plain",
      actual_value: "Plain",
    });
    expect(decodeField(encoded)).toEqual(definition);
    expect(decodeField(encoded).picklist?.[1]).not.toHaveProperty("stage");
  });
  it("round-trips an option's colour and refuses an unknown one", () => {
    const colored = {
      ...field("Region", "picklist"),
      picklist: [{ displayValue: "North", storedValue: "North", color: "green" as const }],
    };
    const encoded = json(encodeField(colored));
    expect(decodeField(encoded)).toEqual(colored);
    encoded.pick_list_values = [{ display_value: "a", actual_value: "a", color: "url(x)" }];
    expect(() => decodeField(encoded)).toThrow(ValidationError);
  });
  it.each([
    { probability: 10 },
    { forecast_category: { name: "Pipeline" } },
    { deal_category: "Open" },
    { probability: 10, forecast_category: { name: "Pipeline" } },
    { probability: 10, deal_category: "Open" },
    { forecast_category: { name: "Pipeline" }, deal_category: "Open" },
    { probability: 10, forecast_category: { name: "Pipeline" }, deal_category: "Other" },
    { probability: -1, forecast_category: { name: "Pipeline" }, deal_category: "Open" },
    { probability: 101, forecast_category: { name: "Pipeline" }, deal_category: "Open" },
    { probability: 1.5, forecast_category: { name: "Pipeline" }, deal_category: "Open" },
    { probability: 10, forecast_category: null, deal_category: "Open" },
  ])("rejects partial or invalid stage metadata %j", (stage) => {
    const encoded = encodeField(definition);
    expect(() =>
      decodeField({
        ...encoded,
        pick_list_values: [
          { display_value: "Qualification", actual_value: "Qualification", ...stage },
        ],
      } as unknown as Parameters<typeof decodeField>[0]),
    ).toThrow(ValidationError);
  });
});

describe("wire input bounds", () => {
  it.each([
    ["ownerlookup", { id: "member-id", name: "Member", email: "member@example.test" }],
    ["lookup", { id: "account", name: "Account" }],
    ["multi_module_lookup", { module: "Contacts", id: "contact", name: "Contact" }],
  ])("rejects unknown keys inside %s without losing valid reference support", (key, ref) => {
    expect(() => decodeInput({ [key]: ref }, metadata)).not.toThrow();
    try {
      decodeInput({ [key]: { ...ref, unexpected: true } }, metadata);
      throw new Error("Expected rejection");
    } catch (error) {
      expect(encodeError(error)).toMatchObject({
        status: 400,
        body: {
          code: "INVALID_DATA",
          status: "error",
          details: { fields: { [key]: ["Unknown reference key."] } },
        },
      });
    }
  });
  it("accepts 500 siblings and rejects 501 at the root or in a nested group", () => {
    const leaf = { field: { api_name: "Company" }, comparator: "equal", value: "Example" };
    const group = (size: number) => ({
      group_operator: "AND",
      group: Array.from({ length: size }, () => leaf),
    });
    expect(decodeCriteria(group(500))).toMatchObject({
      group: Array.from({ length: 500 }, () => ({
        field: "Company",
        comparator: "equal",
        value: "Example",
      })),
    });
    for (const criteria of [group(501), { group_operator: "OR", group: [group(501)] }]) {
      expect(() => decodeCriteria(criteria)).toThrow(ValidationError);
    }
  });
});

describe("activity field codec", () => {
  const metadata: ModuleMetadata = {
    apiName: "Tasks",
    singularLabel: "Task",
    pluralLabel: "Tasks",
    businessCardFields: [],
    layout: [],
    fields: [
      field("id", "bigint"),
      field("Remind_At", "ALARM"),
      field("Recurring_Activity", "RRULE"),
      {
        ...field("Who_Id", "lookup"),
        lookup: { module: "Contacts", modules: ["Contacts", "Leads"] },
      },
    ],
  };
  it("keeps JSON objects opaque even with reference-shaped or token-shaped keys", () => {
    const input = {
      Remind_At: { module: "opaque", id: "opaque", token: "opaque", nested: [null, 2, true] },
      Recurring_Activity: { nested: { rules: ["synthetic"] } },
      Who_Id: { module: "Leads", id: "synthetic-lead", name: "Synthetic Lead" },
    };
    expect(decodeInput(json(encodeInput(input, metadata)), metadata)).toEqual(input);
    const record = { id: "123", fields: { ...input, id: "123" } };
    expect(decodeRecord(json(encodeRecord(record, metadata)), metadata)).toEqual(record);
    for (const definition of metadata.fields)
      expect(decodeField(json(encodeField(definition)))).toEqual(definition);
  });
  it("rejects malformed objects and disallowed reference modules", () => {
    for (const input of [
      { Remind_At: [] },
      { Remind_At: "text" },
      { Recurring_Activity: 1 },
      { Who_Id: { module: "Accounts", id: "synthetic" } },
      { Who_Id: { id: "synthetic" } },
    ]) {
      expect(() => decodeInput(input, metadata)).toThrow(ValidationError);
    }
  });
  it.each(["NEXT7DAYS", "TODAYANDOVERDUE", "CURRENTTIME"] as const)(
    "round trips exact %s tokens",
    (token) => {
      const criteria: Criteria = { field: "Due_Date", comparator: "less_equal", value: { token } };
      const wire = encodeCriteria(criteria);
      if (!wire || "group" in wire) throw new Error("Expected a leaf criterion");
      expect(wire.value).toBe(`\${${token}}`);
      expect(decodeCriteria(json(encodeCriteria(criteria)))).toEqual(criteria);
    },
  );
});

describe("lookup cells of subform rows", () => {
  it("fills in the one target module of a cell sent by id alone", () => {
    const rows = {
      apiName: "Parts",
      dataType: "subform",
      views: {},
      acceptsJsonArray: true,
      subform: {
        columns: [{ apiName: "Part", dataType: "lookup", lookup: { module: "Products" } }],
      },
    } as unknown as FieldDefinition;
    const metadata = { apiName: "Deals", fields: [rows] } as unknown as ModuleMetadata;
    expect(decodeInput({ Parts: [{ Part: { id: "1" } }, { Part: null }] }, metadata).Parts).toEqual(
      [{ Part: { id: "1", module: "Products" } }, { Part: null }],
    );
  });
});
