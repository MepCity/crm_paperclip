import { randomUUID } from "node:crypto";
import { CustomizationService } from "@crm/core/customization";
import { addTestFields, fieldBase } from "@crm/core/customization/test-fields";
import { ForbiddenError, NotFoundError, ValidationError } from "@crm/core/errors";
import { SEARCH_RELEVANCE_SORT_FIELD, subformRows } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeView, encodeCriteria, encodeModule } from "./codec";
import { customizationOperations } from "./customization";
import { decodeError, encodeError } from "./errors";
import {
  type Operation,
  type OperationDeps,
  type OperationRequest,
  operationPath,
  operations,
} from "./operations";

const input = (query: Record<string, string> = {}, body?: unknown): OperationRequest => ({
  params: { module: "Leads", viewId: "all-leads", recordId: "missing" },
  query: { module: "Leads", cvid: "all-leads", ...query },
  body,
});
const json = (value: unknown) => JSON.parse(JSON.stringify(value));
let deps: OperationDeps;
beforeEach(() => {
  deps = {
    records: createFixtureRecordService(
      {
        orgId: randomUUID(),
        orgSlug: "wire-test",
        orgName: "Wire Test",
        userId: "wire-user",
        role: "admin",
      },
      { now: () => new Date("2026-10-04T12:00:00.000Z") },
    ),
    members: async () => [{ userId: "wire-user", name: "Wire User", email: "wire@example.test" }],
  };
});

describe("wire operations", () => {
  it("publishes the single home currency on the agreed GET path", async () => {
    expect(operations.currencies.method).toBe("GET");
    expect(operationPath(operations.currencies)).toBe("/crm/v2.2/org/currencies");
    expect(await operations.currencies.run(deps)).toEqual({
      status: 200,
      body: {
        currencies: [
          { symbol: "TL", iso_code: "TRY", name: "Turkish Lira - TRY", prefix_symbol: true },
        ],
      },
    });
  });
  it("returns the observed envelopes for all read endpoints", async () => {
    const module = await operations.module.run(deps, input());
    expect(json(module)).toEqual({
      status: 200,
      body: { modules: [encodeModule(await deps.records.getModule("Leads"))], revision: "v1:0" },
    });
    expect(json(await operations.views.run(deps, input())).body.custom_views[0]).toEqual({
      id: "all-leads",
      name: "All Leads",
      system_defined: true,
      default: true,
    });
    const fields = json(await operations.fields.run(deps, input())).body.fields;
    expect(fields).toHaveLength(58);
    expect(
      fields.find((field: { api_name: string }) => field.api_name === "Company"),
    ).toMatchObject({ field_label: "Company", data_type: "text", system_mandatory: true });
    expect(json(await operations.layouts.run(deps, input())).body.layouts[0].sections).toHaveLength(
      5,
    );
    expect(json(await operations.views.run(deps, input({ per_page: "11" }))).body).toMatchObject({
      custom_views: expect.any(Array),
      info: { page: 1, per_page: 11, count: 11, more_records: true, default: "all-leads" },
    });
    expect(json(await operations.view.run(deps, input())).body.custom_views[0]).toMatchObject({
      id: "all-leads",
      fields: expect.any(Array),
      criteria: { field: { api_name: "Converted__s" }, comparator: "equal", value: false },
      sort_by: null,
      sort_order: null,
    });
    const bulk = json(await operations.bulk.run(deps, input({ page: "1", per_page: "10" })));
    expect(bulk.status).toBe(200);
    expect(bulk.body.data).toHaveLength(10);
    expect(bulk.body.info).toEqual({
      page: 1,
      per_page: 10,
      count: 10,
      more_records: true,
      sort_by: "id",
      sort_order: "desc",
    });
    const row = bulk.body.data[0];
    expect(row.Owner).toEqual({ id: "wire-user", name: "Wire User", email: "wire@example.test" });
    expect(
      json(
        await operations.record.run(deps, {
          ...input(),
          params: { module: "Leads", recordId: row.id },
        }),
      ).body.data[0].id,
    ).toBe(row.id);
    expect(await operations.count.run(deps, input())).toEqual({
      status: 200,
      body: { count: 236 },
    });
    expect(json(await operations.users.run(deps, input())).body).toEqual({
      users: [{ id: "wire-user", full_name: "Wire User", email: "wire@example.test" }],
      info: { page: 1, per_page: 200, count: 1, more_records: false },
    });
  });
  it("reads the module from the query when static-route params are absent", async () => {
    const request = { query: { module: "Leads" } };
    for (const op of [operations.fields, operations.layouts, operations.views, operations.users])
      expect((await op.run(deps, request)).status).toBe(200);
    await expect(operations.fields.run(deps, { query: {} })).rejects.toMatchObject({
      fieldErrors: { module: expect.any(Array) },
    });
  });

  it("passes view columns union requested fields to the port", async () => {
    const response = json(await operations.bulk.run(deps, input({ fields: "Annual_Revenue" })));
    const row = response.body.data[0];
    expect(row).toHaveProperty("Company");
    expect(row).toHaveProperty("Annual_Revenue");
    expect(row).not.toHaveProperty("Description");
    expect(Object.keys(row).sort()).toEqual(
      [
        "id",
        "Full_Name",
        "Company",
        "Email",
        "Phone",
        "Lead_Source",
        "Owner",
        "Annual_Revenue",
      ].sort(),
    );
    const noFields = json(await operations.bulk.run(deps, input())).body.data[0];
    expect(noFields).toHaveProperty("Company");
    expect(noFields).not.toHaveProperty("Annual_Revenue");
  });

  it("uses the same word matching for list and count and ranks exact names on request", async () => {
    const { id } = await deps.records.create("Accounts", { Account_Name: "İmalat Sanayi" });
    for (let index = 0; index < 12; index++)
      await deps.records.create("Accounts", { Account_Name: `Imalat Şanayi ${index}` });
    const request = {
      params: { module: "Accounts" },
      query: { cvid: "all-accounts", per_page: "10" },
      body: { search: "san. ima" },
    };
    const ordinary = json(await operations.bulk.run(deps, request));
    expect(ordinary.body.data).toHaveLength(10);
    expect(ordinary.body.data.some((row: { id: string }) => row.id === id)).toBe(false);
    expect(await operations.count.run(deps, request)).toEqual({ status: 200, body: { count: 13 } });

    const ranked = json(
      await operations.bulk.run(deps, {
        ...request,
        query: { ...request.query, sort_by: SEARCH_RELEVANCE_SORT_FIELD, sort_order: "desc" },
        body: { search: "imalat sanayi" },
      }),
    );
    expect(ranked.body.data).toHaveLength(10);
    expect(ranked.body.data[0].id).toBe(id);
    expect(ranked.body.info.more_records).toBe(true);
  });

  it("reports the port's applied sort with and without request sort", async () => {
    const body = {
      filters: { field: { api_name: "Company" }, comparator: "equal", value: "Sorting Test" },
    };
    await deps.records.create("Leads", { Company: "Sorting Test", Last_Name: "B" });
    await deps.records.create("Leads", { Company: "Sorting Test", Last_Name: "A" });
    const response = json(
      await operations.bulk.run(
        deps,
        input({ sort_by: "Last_Name", sort_order: "asc", fields: "Last_Name" }, body),
      ),
    );
    expect(response.body.data.map((row: { Last_Name: string }) => row.Last_Name)).toEqual([
      "A",
      "B",
    ]);
    expect(response.body.info).toMatchObject({ sort_by: "Last_Name", sort_order: "asc" });
    expect(json(await operations.bulk.run(deps, input())).body.info).toMatchObject({
      sort_by: "id",
      sort_order: "desc",
    });
    const getView = deps.records.getView.bind(deps.records);
    deps.records.getView = async (module, id) => ({
      ...(await getView(module, id)),
      sort: { field: "Company", order: "desc" },
    });
    const list = deps.records.list.bind(deps.records);
    vi.spyOn(deps.records, "list").mockImplementation(async (module, query) => ({
      ...(await list(module, query)),
      sort: { field: "Email", order: "asc" },
    }));
    for (const query of [{}, { sort_by: "Last_Name", sort_order: "desc" }] as Record<
      string,
      string
    >[])
      expect(json(await operations.bulk.run(deps, input(query))).body.info).toMatchObject({
        sort_by: "Email",
        sort_order: "asc",
      });
  });
  it.each(["My Leads", "Recently Created Leads"])(
    "lists and counts the token criteria of %s through JSON",
    async (name) => {
      const view = (await deps.records.listViews("Leads")).find((view) => view.name === name);
      if (!view?.criteria) throw new Error("Missing token view");
      const selected = json(
        await operations.view.run(deps, {
          ...input(),
          params: { module: "Leads", viewId: view.id },
        }),
      ).body.custom_views[0];
      expect(decodeView(selected)).toEqual(view);
      const filters =
        name === "My Leads"
          ? view.criteria
          : {
              groupOperator: "and" as const,
              group: [
                {
                  field: "Created_Time",
                  comparator: "less_equal" as const,
                  value: { token: "AGEINDAYS" as const, offset: 31 },
                },
                { field: "Converted__s", comparator: "equal" as const, value: false },
              ],
            };
      const body = json({ filters: encodeCriteria(filters) });
      // Common_Status is absent from metadata and ignored only on saved views.
      // Filter requests carry the token leaves on known fields.
      const expected = await deps.records.list("Leads", {
        viewId: view.id,
        page: 1,
        perPage: 100,
      });
      expect(expected.records.length).toBeGreaterThan(0);
      const count = await deps.records.count("Leads", { viewId: view.id });
      for (const request of [
        input({ cvid: view.id, per_page: "100" }),
        input({ per_page: "100" }, body),
      ]) {
        const result = json(await operations.bulk.run(deps, request));
        expect(result.status).toBe(200);
        expect(result.body.data.map((row: { id: string }) => row.id)).toEqual(
          expected.records.map((row) => row.id),
        );
        expect(await operations.count.run(deps, request)).toEqual({ status: 200, body: { count } });
      }
    },
  );
  it("returns a filters-keyed 400 for an unknown comparator on bulk and count", async () => {
    for (const op of [operations.bulk, operations.count]) {
      const error = await op
        .run(
          deps,
          input(
            {},
            {
              filters: { field: { api_name: "Company" }, comparator: "unknown", value: "Example" },
            },
          ),
        )
        .catch((error: unknown) => error);
      expect(error).toBeInstanceOf(ValidationError);
      expect(encodeError(error)).toMatchObject({
        status: 400,
        body: { code: "INVALID_DATA", details: { fields: { filters: expect.any(Array) } } },
      });
    }
  });
  it("combines nested filters and search for list and count", async () => {
    await deps.records.create("Leads", { Company: "Filter Test", Last_Name: "Target" });
    await deps.records.create("Leads", { Company: "Filter Test", Last_Name: "Other" });
    const body = {
      filters: {
        group_operator: "AND",
        group: [{ field: { api_name: "Company" }, comparator: "equal", value: "Filter Test" }],
      },
      search: "target",
    };
    expect(json(await operations.bulk.run(deps, input({}, body))).body.data).toHaveLength(1);
    expect(await operations.count.run(deps, input({}, body))).toEqual({
      status: 200,
      body: { count: 1 },
    });
  });
  it("returns 204 with no body for empty collections", async () => {
    expect(
      await operations.bulk.run(deps, input({}, { search: "No_Record_Can_Match_This" })),
    ).toEqual({ status: 204, body: null });
    expect(await operations.views.run(deps, input({ page: "1000" }))).toEqual({
      status: 204,
      body: null,
    });
    expect(await operations.users.run({ ...deps, members: async () => [] }, input())).toEqual({
      status: 204,
      body: null,
    });
    expect(
      await operations.count.run(deps, input({}, { search: "No_Record_Can_Match_This" })),
    ).toEqual({ status: 200, body: { count: 0 } });
  });
  it("returns keyed 400 errors for invalid parameters and bodies", async () => {
    for (const [key, query] of [
      ["page", { page: "0" }],
      ["page", { page: "1.5" }],
      ["page", { page: "9007199254740992" }],
      ["perPage", { per_page: "11" }],
      ["perPage", { per_page: "0" }],
      ["fields", { fields: "Unknown_Field" }],
      ["fields", { fields: "" }],
      ["sort", { sort_order: "asc" }],
      ["sort", { sort_by: "Unknown_Field", sort_order: "asc" }],
    ] as const) {
      const error = await operations.bulk.run(deps, input(query)).catch((error: unknown) => error);
      expect(error).toBeInstanceOf(ValidationError);
      expect(encodeError(error)).toMatchObject({
        status: 400,
        body: { details: { fields: { [key]: expect.any(Array) } } },
      });
    }
    for (const op of [operations.views, operations.users]) {
      await expect(op.run(deps, input({ page: "0" }))).rejects.toMatchObject({
        fieldErrors: { page: expect.any(Array) },
      });
      await expect(op.run(deps, input({ per_page: "-1" }))).rejects.toMatchObject({
        fieldErrors: { perPage: expect.any(Array) },
      });
    }
    for (const body of [
      { filters: {} },
      { search: 12 },
      { filters: { group: [], group_operator: "xor" } },
      {
        filters: {
          group_operator: "and",
          group: [{ field: { api_name: "Company" }, comparator: "equal", value: "Example" }],
        },
      },
    ])
      await expect(operations.count.run(deps, input({}, body))).rejects.toBeInstanceOf(
        ValidationError,
      );
    for (const op of [operations.bulk, operations.count]) {
      const error = await op
        .run(deps, input({}, { filters: { group_operator: "and", group: [] } }))
        .catch((failure: unknown) => failure);
      expect(error).toBeInstanceOf(ValidationError);
      expect(encodeError(error)).toMatchObject({
        status: 400,
        body: { details: { fields: { filters: expect.any(Array) } } },
      });
    }
    await expect(
      operations.count.run(deps, { ...input(), request: { text: async () => "{" } }),
    ).rejects.toMatchObject({ fieldErrors: { data: expect.any(Array) } });
    for (const body of [
      undefined,
      {},
      { data: [] },
      { data: Array(101).fill({}) },
      { data: [{ Owner: "bad-shape" }] },
    ])
      await expect(operations.create.run(deps, input({}, body))).rejects.toBeInstanceOf(
        ValidationError,
      );
    await expect(
      operations.delete.run(deps, { ...input(), params: { module: "Leads" } }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
  it("writes each of several records like a request of its own", async () => {
    const run = async (operation: Operation, body: unknown) =>
      json(await operation.run(deps, input({}, body)));
    const row = { Company: "Example", Last_Name: "One", Email: "one@example.test" };
    const { status, body } = await run(operations.create, { data: [row, row] });
    expect(status).toBe(200);
    expect(body.data).toMatchObject([{ code: "SUCCESS" }, { code: "SUCCESS" }]);
    // Which of the two is meant is not guessed.
    expect(
      await run(operations.upsert, { data: [row, { ...row, Email: "x@example.test" }] }),
    ).toMatchObject({
      status: 207,
      body: { data: [{ code: "DUPLICATE_DATA" }, { action: "insert" }] },
    });
    // Other modules are recognized by their name.
    const accounts = { ...input({}, { data: [{ Account_Name: "Upsert Co" }] }) };
    accounts.params = { module: "Accounts" };
    for (const action of ["insert", "update"])
      expect(json(await operations.upsert.run(deps, accounts)).body.data).toMatchObject([
        { action, duplicate_field: action === "update" ? "Account_Name" : null },
      ]);
    for (const [operation, bad] of [
      [operations.create, { data: [row, row], clone_from: "1" }],
      [operations.create, { data: [] }],
      [operations.updateSeveral, { data: {} }],
      [operations.upsert, { data: [row], duplicate_check_fields: ["Company"] }],
      [operations.upsert, { data: [row], duplicate_check_fields: "Email" }],
    ] as const)
      await expect(run(operation, bad)).rejects.toBeInstanceOf(ValidationError);
    // An error of the server spoils one result and not the others.
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    vi.spyOn(deps.records, "create").mockRejectedValueOnce(new Error("secret"));
    const broken = await run(operations.create, { data: [row, row] });
    expect(broken).toMatchObject({ status: 207, body: { data: [{ code: "INTERNAL_ERROR" }, {}] } });
    expect(JSON.stringify(broken)).not.toContain("secret");
  });
  it("denies customization mutations before decoding when no command service is bound", async () => {
    for (const op of Object.values(customizationOperations))
      await expect(op.run(deps, input({}, {}))).rejects.toBeInstanceOf(ForbiddenError);
  });
  it("returns 404 for unknown modules, views and records", async () => {
    const data = [{ Company: "Example", Last_Name: "Example" }];
    const taken = new Map<unknown, object | undefined>([
      [operations.create, { data }],
      [operations.update, { data }],
      [operations.updateSeveral, { data }],
      [operations.upsert, { data }],
      [operations.massUpdate, { data, ids: ["missing"] }],
      [operations.massDelete, { ids: ["missing"] }],
      [operations.deletePreview, { ids: ["missing"] }],
      [operations.changeOwner, { ids: ["missing"], owner: { id: "wire-user" } }],
      [operations.merge, { masterId: "missing", duplicateIds: ["other"], values: {} }],
      [operations.duplicateGroups, { fields: ["Last_Name"] }],
      [operations.lists, { lists: [null] }],
      [operations.deduplicate, { fields: ["Last_Name"] }],
      [operations.convertLead, {}],
      [operations.bulk, undefined],
      [operations.count, undefined],
      [operations.summarize, undefined],
    ]);
    for (const op of Object.values(operations).filter(
      (op) =>
        op !== operations.users &&
        op !== operations.currencies &&
        op !== operations.taxes &&
        op !== operations.bookingSettings &&
        op !== operations.saveBookingSettings &&
        op !== operations.saveTaxes &&
        op !== operations.search &&
        op !== operations.viewShareSubjects &&
        !Object.values(customizationOperations).includes(op),
    )) {
      await expect(
        op.run(deps, {
          ...input(
            { ids: "missing", group_by: "Stage" },
            taken.has(op)
              ? taken.get(op)
              : { custom_views: [{ name: "Example", fields: [{ api_name: "Last_Name" }] }] },
          ),
          params: { module: "Never_A_Module", viewId: "missing", recordId: "missing" },
        }),
      ).rejects.toBeInstanceOf(NotFoundError);
    }
    await expect(
      operations.view.run(deps, { ...input(), params: { viewId: "missing" } }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(operations.bulk.run(deps, input({ cvid: "missing" }))).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(operations.record.run(deps, input())).rejects.toBeInstanceOf(NotFoundError);
  });
  it("creates, reads, updates and deletes using the documented write envelope", async () => {
    const created = json(
      await operations.create.run(
        deps,
        input({}, { data: [{ Company: "CRUD Example", Last_Name: "Original" }] }),
      ),
    );
    expect(created).toMatchObject({
      status: 200,
      body: {
        data: [
          {
            code: "SUCCESS",
            details: {
              id: expect.any(String),
              Modified_Time: expect.any(String),
              Created_Time: expect.any(String),
              Modified_By: { id: "wire-user" },
              Created_By: { id: "wire-user" },
            },
            message: "record added",
            status: "success",
          },
        ],
      },
    });
    const id = created.body.data[0].details.id;
    const request = { ...input(), params: { module: "Leads", recordId: id } };
    expect(json(await operations.record.run(deps, request)).body.data[0]).toMatchObject({
      id,
      Last_Name: "Original",
    });
    expect(
      await operations.update.run(deps, { ...request, body: { data: [{ Last_Name: "Updated" }] } }),
    ).toMatchObject({
      status: 200,
      body: {
        data: [{ code: "SUCCESS", details: { id }, message: "record updated", status: "success" }],
      },
    });
    expect(json(await operations.record.run(deps, request)).body.data[0]).toMatchObject({
      id,
      Last_Name: "Updated",
    });
    expect(await operations.delete.run(deps, request)).toEqual({
      status: 200,
      body: {
        data: [{ code: "SUCCESS", details: { id }, message: "record deleted", status: "success" }],
      },
    });
    await expect(operations.record.run(deps, request)).rejects.toBeInstanceOf(NotFoundError);
  });
  it("resolves write response members before persisting create or update", async () => {
    const broken = {
      ...deps,
      members: async () => {
        throw new Error("Member source unavailable.");
      },
    };
    const create = vi.spyOn(deps.records, "create");
    await expect(
      operations.create.run(
        broken,
        input({}, { data: [{ Company: "Example", Last_Name: "Example" }] }),
      ),
    ).rejects.toThrow("Member source unavailable.");
    expect(create).not.toHaveBeenCalled();
    const record = await deps.records.create("Leads", { Company: "Example", Last_Name: "Example" });
    const update = vi.spyOn(deps.records, "update");
    await expect(
      operations.update.run(broken, {
        ...input(),
        params: { module: "Leads", recordId: record.id },
        body: { data: [{ Company: "Rejected" }] },
      }),
    ).rejects.toThrow("Member source unavailable.");
    expect(update).not.toHaveBeenCalled();
    expect(await deps.records.get("Leads", record.id)).toEqual(record);
  });
  it("builds escaped browser paths from the inventory", () => {
    expect(operationPath(operations.record, { module: "Leads", recordId: "id/with space" })).toBe(
      "/crm/v2.2/Leads/id%2Fwith%20space",
    );
    expect(() => operationPath(operations.view)).toThrow(ValidationError);
  });
});

it("serves child CRUD and criteria on existing generic endpoints", async () => {
  const contact = await deps.records.create("Contacts", { Last_Name: "Synthetic Contact" });
  const account = await deps.records.create("Accounts", { Account_Name: "Synthetic Account" });
  const deal = await deps.records.create("Deals", {
    Deal_Name: "Synthetic Deal",
    Stage: "Qualification",
    Closing_Date: "2026-10-30",
    Account_Name: { module: "Accounts", id: account.id },
  });
  for (const [module, row, field, parentId, update] of [
    [
      "Notes",
      { Parent_Id: { module: "Contacts", id: contact.id }, Note_Title: "Synthetic note" },
      "Parent_Id",
      contact.id,
      { Note_Title: "Updated note" },
    ],
    [
      "Contact_Roles",
      { Deal: { id: deal.id }, Contact: { id: contact.id }, Contact_Role: "Purchasing" },
      "Deal",
      deal.id,
      { Contact_Role: "Evaluator" },
    ],
  ] as const) {
    const viewId = (await deps.records.listViews(module))[0]?.id;
    if (!viewId) throw new Error("Missing child view");
    const request = { params: { module }, query: { cvid: viewId }, body: { data: [row] } };
    const created = json(await operations.create.run(deps, request));
    const id = created.body.data[0].details.id;
    expect(typeof id).toBe("string");
    expect(
      json(await operations.record.run(deps, { ...request, params: { module, recordId: id } })).body
        .data[0],
    ).toMatchObject(row);
    const listed = json(
      await operations.bulk.run(deps, {
        ...request,
        body: { filters: encodeCriteria({ field, comparator: "equal", value: parentId }) },
      }),
    );
    expect(listed.body.data.map((item: { id: string }) => item.id)).toEqual([id]);
    await operations.update.run(deps, {
      ...request,
      params: { module, recordId: id },
      body: { data: [update] },
    });
    expect(
      json(await operations.record.run(deps, { ...request, params: { module, recordId: id } })).body
        .data[0],
    ).toMatchObject(update);
    await operations.delete.run(deps, { ...request, params: { module, recordId: id } });
    await expect(deps.records.get(module, id)).rejects.toBeInstanceOf(NotFoundError);
  }
  const fields = json(await operations.fields.run(deps, { params: { module: "Notes" }, query: {} }))
    .body.fields;
  expect(
    fields.find((field: { api_name: string }) => field.api_name === "Note_Title").mass_update,
  ).toBe(true);
});

it.each([
  [
    "Cases",
    { Subject: "Wire case", Status: "New", Case_Origin: "Email" },
    "Subject",
    "Case_Number",
    30,
  ],
  [
    "Solutions",
    { Solution_Title: "Wire solution", Question: "Q", Answer: "A" },
    "Solution_Title",
    "Solution_Number",
    20,
  ],
] as const)(
  "serves %s through the generic metadata and CRUD operations",
  async (module, row, title, number, fieldCount) => {
    const request = {
      params: { module },
      query: { cvid: `all-${module.toLowerCase()}` },
      body: { data: [row] },
    };
    const fields = json(await operations.fields.run(deps, request)).body.fields;
    expect(fields).toHaveLength(fieldCount);
    expect(fields.find((field: { api_name: string }) => field.api_name === number)).toMatchObject({
      data_type: "autonumber",
      read_only: true,
    });
    const created = json(await operations.create.run(deps, request));
    const id = created.body.data[0].details.id;
    const recordRequest = { ...request, params: { module, recordId: id } };
    const read = json(await operations.record.run(deps, recordRequest)).body.data[0];
    expect(read).toMatchObject(row);
    expect(read[number]).toMatch(/^\d+$/);
    const filter = {
      filters: encodeCriteria({
        field: title,
        comparator: "equal",
        value: row[title as keyof typeof row] as string,
      }),
    };
    expect(
      json(await operations.bulk.run(deps, { ...request, body: filter })).body.data.map(
        (item: { id: string }) => item.id,
      ),
    ).toEqual([id]);
    expect(json(await operations.count.run(deps, { ...request, body: filter })).body.count).toBe(1);
    await operations.update.run(deps, {
      ...recordRequest,
      body: { data: [{ [title]: "Updated wire record" }] },
    });
    expect(json(await operations.record.run(deps, recordRequest)).body.data[0][number]).toBe(
      read[number],
    );
    await operations.delete.run(deps, recordRequest);
    await expect(deps.records.get(module, id)).rejects.toBeInstanceOf(NotFoundError);
  },
);

it.each(["Tasks", "Events", "Calls", "Campaigns", "Cases", "Solutions"])(
  "decodes Notes Parent_Id plus $se_module for %s and rejects mismatches",
  async (module) => {
    const view = (await deps.records.listViews(module)).find((view) => view.criteria === null);
    if (!view) throw new Error("Missing view");
    const parent = (await deps.records.list(module, { viewId: view.id, page: 1, perPage: 10 }))
      .records[0];
    if (!parent) throw new Error("Missing parent");
    const request = {
      params: { module: "Notes" },
      query: {},
      body: {
        data: [{ Parent_Id: { id: parent.id }, $se_module: module, Note_Content: "Wire note" }],
      },
    };
    const created = json(await operations.create.run(deps, request));
    const note = await deps.records.get("Notes", created.body.data[0].details.id);
    expect(note.fields.Parent_Id).toMatchObject({ module, id: parent.id });
    for (const row of [
      { Parent_Id: { id: parent.id }, $se_module: "Unknown" },
      { Parent_Id: { id: parent.id, module: "Leads" }, $se_module: module },
      { Parent_Id: { id: parent.id }, $se_module: null },
    ]) {
      await expect(
        operations.create.run(deps, { ...request, body: { data: [row] } }),
      ).rejects.toBeInstanceOf(ValidationError);
    }
  },
);

describe("guarded record updates", () => {
  const updateRequest = (recordId: string, body: unknown, date?: string, module = "Leads") => ({
    params: { module, recordId },
    query: {},
    body,
    ...(date === undefined
      ? {}
      : {
          request: new Request("http://localhost", {
            headers: { "If-Unmodified-Since": date },
          }),
        }),
  });

  it("refuses stale headers for single, batch and upsert writes", async () => {
    const lead = await deps.records.create("Leads", {
      Last_Name: "Example",
      Company: "Original",
      Email: "lead@example.test",
    });
    const old = "Sun, 04 Oct 2026 11:59:59 GMT";
    const failure = { code: "ALREADY_MODIFIED", status: "error", details: {} };
    await expect(
      operations.update.run(deps, updateRequest(lead.id, { data: [{ Company: "Refused" }] }, old)),
    ).rejects.toSatisfy((error: unknown) => {
      expect(encodeError(error)).toMatchObject({ status: 412, body: failure });
      return true;
    });
    await expect(
      operations.updateSeveral.run(
        deps,
        updateRequest(
          lead.id,
          {
            data: [{ id: lead.id, Company: "Refused" }],
          },
          old,
        ),
      ),
    ).resolves.toMatchObject({ status: 412, body: { data: [failure] } });
    await expect(
      operations.upsert.run(
        deps,
        updateRequest(
          lead.id,
          {
            data: [
              { Email: "lead@example.test", Company: "Refused" },
              { Last_Name: "New", Company: "Inserted", Email: "new@example.test" },
            ],
          },
          old,
        ),
      ),
    ).resolves.toMatchObject({ status: 207, body: { data: [failure, { action: "insert" }] } });
    expect((await deps.records.get("Leads", lead.id)).fields.Company).toBe("Original");
  });

  it("uses header precision and rejects unreadable dates as INVALID_DATA", async () => {
    const lead = await deps.records.create(
      "Leads",
      { Last_Name: "Example", Company: "Original" },
      {
        sourceTimes: { modifiedTime: "2026-10-04T12:00:00.123Z" },
      },
    );
    const body = { data: [{ Company: "Accepted" }] };
    for (const bad of ["2026-10-04", "2026-10-04T12:00:00", "2026-02-30T12:00:00Z"]) {
      const error = await operations.update
        .run(deps, updateRequest(lead.id, body, bad))
        .catch((error: unknown) => error);
      expect(encodeError(error)).toMatchObject({
        status: 400,
        body: {
          code: "INVALID_DATA",
          details: { fields: { "If-Unmodified-Since": expect.any(Array) } },
        },
      });
    }
    await expect(
      operations.update.run(deps, updateRequest(lead.id, body, "2026-10-04T15:00:00.122+03:00")),
    ).rejects.toMatchObject({ code: "already_modified" });
    await expect(
      operations.update.run(deps, updateRequest(lead.id, body, "2026-10-04T15:00:00+03:00")),
    ).resolves.toMatchObject({ status: 200 });
  });

  it("requires exactly one seen entry for every updated field", async () => {
    const lead = await deps.records.create("Leads", { Last_Name: "Example", Company: "Original" });
    for (const seen of [null, [], {}, { Company: "Original", Phone: null }]) {
      await expect(
        operations.update.run(
          deps,
          updateRequest(lead.id, {
            data: [{ Company: "Changed" }],
            seen,
          }),
        ),
      ).rejects.toMatchObject({ code: "validation" });
    }
    const error = await operations.update
      .run(
        deps,
        updateRequest(lead.id, {
          data: [{ Company: "Changed" }],
          seen: { Company: false },
        }),
      )
      .catch((error: unknown) => error);
    expect(encodeError(error)).toMatchObject({
      status: 409,
      body: { code: "record_changed", details: { current: { Company: "Original" } } },
    });
    expect(decodeError(409, encodeError(error).body)).toMatchObject({
      code: "record_changed",
      current: { Company: "Original" },
    });
  });

  it("patches subform cells using the row's current value and deletes omitted rows", async () => {
    const ctx = {
      orgId: randomUUID(),
      orgSlug: "wire-subform",
      orgName: "Example organization",
      userId: "editor",
      role: "admin" as const,
    };
    await addTestFields(ctx, "Accounts", [
      {
        ...fieldBase,
        apiName: "Work",
        label: "Work",
        dataType: "subform",
        acceptsJsonArray: true,
        massUpdate: false,
        subform: {
          type: "standard",
          maxRows: 5,
          reorder: true,
          columns: [
            { apiName: "Hours", label: "Hours", dataType: "integer" },
            { apiName: "Task", label: "Task", dataType: "text" },
          ],
        },
      },
    ]);
    const records = createFixtureRecordService(ctx);
    const account = await records.create("Accounts", {
      Account_Name: "Example",
      Work: [
        { Task: "Keep", Hours: 2 },
        { Task: "Remove", Hours: 3 },
      ],
    });
    const [row] = subformRows(account.fields.Work);
    await expect(
      operations.update.run(
        { ...deps, records },
        updateRequest(
          account.id,
          {
            data: [
              {
                Work: [
                  { id: row?.id, Hours: 5 },
                  { Task: "Add", Hours: 7 },
                ],
              },
            ],
          },
          undefined,
          "Accounts",
        ),
      ),
    ).resolves.toMatchObject({ status: 200 });
    expect((await records.get("Accounts", account.id)).fields.Work).toMatchObject([
      { id: row?.id, Task: "Keep", Hours: 5 },
      { Task: "Add", Hours: 7 },
    ]);
  });

  it("accepts a stored value from a retired subform column in seen while saving beside it", async () => {
    const ctx = {
      orgId: randomUUID(),
      orgSlug: "wire-retired-column",
      orgName: "Example organization",
      userId: "editor",
      role: "admin" as const,
    };
    const task = { apiName: "Task", label: "Task", dataType: "text" } as const;
    const subform = { type: "standard", maxRows: 5, reorder: true } as const;
    await addTestFields(ctx, "Accounts", [
      {
        ...fieldBase,
        apiName: "Work",
        label: "Work",
        dataType: "subform",
        acceptsJsonArray: true,
        massUpdate: false,
        subform: {
          ...subform,
          columns: [task, { apiName: "Hours", label: "Hours", dataType: "integer" }],
        },
      },
    ]);
    const records = createFixtureRecordService(ctx);
    const account = await records.create("Accounts", {
      Account_Name: "Example",
      Work: [{ Task: "Keep", Hours: 2 }],
    });
    const before = (await records.get("Accounts", account.id)).fields;
    const [row] = subformRows(before.Work);
    expect(row).toMatchObject({ Task: "Keep", Hours: 2 });
    const { fields, revision } = await records.getModuleProjection("Accounts");
    const fieldId = fields.find(({ apiName }) => apiName === "Work")?.id;
    if (!row?.id || !fieldId) throw new Error("Expected the saved row and field.");
    await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
      "Accounts",
      {
        expectedRevision: revision,
        command: {
          type: "field.patch",
          fieldId,
          properties: { subform: { ...subform, columns: [task] } },
        },
      },
      ["field.patch"],
    );

    await expect(records.validateUpdate("Accounts", { Work: [row] })).rejects.toMatchObject({
      code: "validation",
      fieldErrors: { "Work[0].Hours": ["Unknown field."] },
    });
    await expect(
      operations.update.run(
        { ...deps, records },
        updateRequest(
          account.id,
          {
            data: [{ Account_Name: "Renamed", Work: [{ id: row.id, Task: "Keep" }] }],
            seen: { Account_Name: before.Account_Name, Work: before.Work },
          },
          undefined,
          "Accounts",
        ),
      ),
    ).resolves.toMatchObject({ status: 200 });
    const saved = (await records.get("Accounts", account.id)).fields;
    expect(saved.Account_Name).toBe("Renamed");
    expect(saved.Work).toEqual([{ id: row.id, Task: "Keep" }]);
  });

  it("validates the seen row list and its IDs without validating its cells", async () => {
    const account = await deps.records.create("Accounts", { Account_Name: "Example" });
    const quote = await deps.records.create("Quotes", {
      Subject: "Example",
      Account_Name: { module: "Accounts", id: account.id },
      Quoted_Items: [
        {
          Product_Name: { module: "Products", id: "310000000000000001" },
          Quantity: 2,
          List_Price: 100,
        },
      ],
    });
    const [row] = subformRows(quote.fields.Quoted_Items);
    if (!row?.id) throw new Error("Expected a saved line.");
    const write = (seen: unknown) =>
      operations.update.run(
        deps,
        updateRequest(
          quote.id,
          {
            data: [{ Subject: "Renamed", Quoted_Items: [row] }],
            seen: { Subject: "Example", Quoted_Items: seen },
          },
          undefined,
          "Quotes",
        ),
      );
    for (const malformed of [
      row,
      [null],
      [{}],
      [{ id: 1 }],
      [row, row],
      Array.from({ length: 201 }, (_, id) => ({ id: String(id) })),
    ]) {
      await expect(write(malformed)).rejects.toMatchObject({
        code: "validation",
        fieldErrors: { seen: expect.any(Array) },
      });
    }
    await expect(
      write([{ ...row, Net_Total: "200.00", Legacy_Cell: { opaque: true } }]),
    ).resolves.toMatchObject({ status: 200 });
    expect((await deps.records.get("Quotes", quote.id)).fields).toMatchObject({
      Subject: "Renamed",
      Grand_Total: 200,
    });
  });

  it("switches line and document discounts between amount and percentage on API updates", async () => {
    const account = await deps.records.create("Accounts", { Account_Name: "Example" });
    const quote = await deps.records.create("Quotes", {
      Subject: "Example",
      Account_Name: { module: "Accounts", id: account.id },
      Discount_Percentage: 10,
      Quoted_Items: [
        {
          Product_Name: { module: "Products", id: "310000000000000001" },
          Quantity: 2,
          List_Price: 100,
          Discount_Percentage: 10,
        },
      ],
    });
    const [row] = subformRows(quote.fields.Quoted_Items);
    if (!row?.id) throw new Error("Expected a saved line.");
    const patch = async (data: object) => {
      await expect(
        operations.update.run(deps, updateRequest(quote.id, { data: [data] }, undefined, "Quotes")),
      ).resolves.toMatchObject({ status: 200 });
      return (await deps.records.get("Quotes", quote.id)).fields;
    };
    expect(await patch({ Quoted_Items: [{ id: row.id, Discount: 5 }] })).toMatchObject({
      Quoted_Items: [{ id: row.id, Discount: 5, Discount_Percentage: null, Net_Total: 195 }],
      Discount_Percentage: 10,
      Grand_Total: 175.5,
    });
    expect(await patch({ Discount: 10 })).toMatchObject({
      Discount: 10,
      Discount_Percentage: null,
      Grand_Total: 185,
    });
    expect(await patch({ Quoted_Items: [{ id: row.id, Discount_Percentage: 20 }] })).toMatchObject({
      Quoted_Items: [{ id: row.id, Discount: 40, Discount_Percentage: 20, Net_Total: 160 }],
      Grand_Total: 150,
    });
    expect(await patch({ Discount_Percentage: 25 })).toMatchObject({
      Discount: 40,
      Discount_Percentage: 25,
      Grand_Total: 120,
    });
    await expect(
      operations.update.run(
        deps,
        updateRequest(
          quote.id,
          {
            data: [{ Discount: 5 }],
            seen: { Discount: 40 },
          },
          undefined,
          "Quotes",
        ),
      ),
    ).resolves.toMatchObject({ status: 200 });
    expect((await deps.records.get("Quotes", quote.id)).fields).toMatchObject({
      Discount: 5,
      Discount_Percentage: null,
      Grand_Total: 155,
    });
  });

  it.each([
    ["Quotes", "Quoted_Items"],
    ["Sales_Orders", "Ordered_Items"],
    ["Purchase_Orders", "Purchase_Items"],
    ["Invoices", "Invoiced_Items"],
  ])("compares the half of a discount of %s that `seen` holds", async (module, lines) => {
    const account = await deps.records.create("Accounts", { Account_Name: "Example" });
    const vendor = await deps.records.create("Vendors", { Vendor_Name: "Example" });
    const { id } = await deps.records.create(module, {
      Subject: "Example",
      ...(module === "Purchase_Orders"
        ? { Vendor_Name: { module: "Vendors", id: vendor.id } }
        : { Account_Name: { module: "Accounts", id: account.id } }),
      Discount: 15,
      [lines]: [
        {
          Product_Name: { module: "Products", id: "310000000000000001" },
          ...{ Quantity: 3, List_Price: 100 },
        },
      ],
    });
    const write = (seen: number) =>
      operations.update.run(
        deps,
        updateRequest(id, { data: [{ Discount: 5 }], seen: { Discount: seen } }, undefined, module),
      );
    await deps.records.update(module, id, { Discount_Percentage: 10 });
    await expect(write(15)).rejects.toMatchObject({
      ...{ code: "record_changed", current: { Discount: 30, Discount_Percentage: 10 } },
    });
    await expect(write(30)).resolves.toMatchObject({ status: 200 });
    expect((await deps.records.get(module, id)).fields).toMatchObject({
      ...{ Discount: 5, Discount_Percentage: null },
    });
  });

  it("patches, deletes and creates product rows and refuses unknown ids", async () => {
    const account = await deps.records.create("Accounts", { Account_Name: "Example" });
    const line = {
      Product_Name: { module: "Products", id: "310000000000000001" },
      List_Price: 100,
      Quantity: 2,
    };
    const quote = await deps.records.create("Quotes", {
      Subject: "Example",
      Account_Name: { module: "Accounts", id: account.id },
      Quoted_Items: [line, line, line],
    });
    const [kept, removed] = subformRows(quote.fields.Quoted_Items);
    const patch = (rows: unknown[]) =>
      operations.update.run(
        deps,
        updateRequest(quote.id, { data: [{ Quoted_Items: rows }] }, undefined, "Quotes"),
      );
    await expect(patch([{ id: "unknown", Quantity: 9 }])).rejects.toMatchObject({
      code: "validation",
    });
    await expect(
      patch([
        { id: kept?.id, Quantity: 5 },
        { id: removed?.id, _delete: null },
        { ...line, Quantity: 7 },
      ]),
    ).resolves.toMatchObject({ status: 200 });
    const record = await deps.records.get("Quotes", quote.id);
    expect(record.fields.Grand_Total).toBe(1200);
    expect(record.fields.Quoted_Items).toMatchObject([
      { id: kept?.id, List_Price: 100, Quantity: 5 },
      { Quantity: 7 },
    ]);
  });
});

it("rejects a lossy JSON number before adding, editing or mass updating a record", async () => {
  const record = await deps.records.create("Leads", {
    Last_Name: "Example",
    Company: "Example",
    Annual_Revenue: 12.5,
  });
  const request = (method: string, body: string) => ({
    ...input(),
    params: { module: "Leads", recordId: record.id },
    request: new Request("http://localhost/crm/v2.2/Leads", { method, body }),
  });
  const row = '"Annual_Revenue":999999999999999999999999.99';
  const error = {
    fieldErrors: { Annual_Revenue: ["This number is too large to store accurately."] },
  };
  await expect(
    operations.create.run(
      deps,
      request("POST", `{"data":[{"Last_Name":"Rejected","Company":"Example",${row}}]}`),
    ),
  ).rejects.toMatchObject(error);
  await expect(
    operations.update.run(deps, request("PUT", `{"data":[{${row}}]}`)),
  ).rejects.toMatchObject(error);
  await expect(
    operations.massUpdate.run(deps, request("POST", `{"ids":["${record.id}"],"data":[{${row}}]}`)),
  ).rejects.toMatchObject(error);
  const several = await operations.updateSeveral.run(
    deps,
    request("PUT", `{"data":[{"id":"${record.id}",${row}}]}`),
  );
  expect(several).toMatchObject({ body: { data: [{ details: { fields: error.fieldErrors } }] } });
  await operations.update.run(deps, request("PUT", '{"data":[{"Annual_Revenue":12.75e0}]}'));
  expect((await deps.records.get("Leads", record.id)).fields.Annual_Revenue).toBe(12.75);
});
