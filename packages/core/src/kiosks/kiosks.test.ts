// biome-ignore-all lint/suspicious/noTemplateCurlyInString: references in kiosk texts look like this
import { describe, expect, it } from "vitest";
import { testOrg, testRecords } from "../blueprints/testing";
import { compare } from "../configuration/diff";
import type { Item } from "../configuration/items";
import { pack, unpack } from "../copy-customization/package";
import { ValidationError } from "../errors";
import type { FieldDefinition } from "../records/contract";
import {
  apiNameOf,
  type FieldsOf,
  fits,
  inputField,
  type KioskDefinition,
  type KioskElement,
  type KioskFunctionInfo,
  kioskReferences,
  loopBody,
  outletsOf,
  recordSources,
  withOutlet,
} from "./model";
import { act, decision, fixed, input, kiosk, loop, ref, screen } from "./testing";
import { assertKioskPublishable, type PublishCheckOptions, parseKiosk } from "./validate";
import { KioskValues, newState } from "./values";

const service = testRecords(testOrg());
const fileField = (apiName: string, dataType: "fileupload" | "imageupload", maxFiles: number) =>
  ({
    apiName,
    label: apiName,
    dataType,
    required: false,
    readOnly: false,
    unique: false,
    massUpdate: false,
    custom: true,
    upload: { maxFiles },
    views: { view: true, create: true, edit: true, quickCreate: true },
  }) as FieldDefinition;
const known = new Map(
  await Promise.all(
    ["Leads", "Contacts", "Accounts", "Deals", "Tasks"].map(async (name) => {
      const base = (await service.getModule(name)).fields;
      const extra =
        name === "Leads"
          ? [fileField("Brochure", "fileupload", 2), fileField("Photo", "imageupload", 8)]
          : name === "Contacts"
            ? [fileField("Resume", "fileupload", 5), fileField("Avatar", "imageupload", 3)]
            : [];
      return [name, [...base, ...extra]] as const;
    }),
  ),
);
const fieldsOf: FieldsOf = (module) => known.get(module) ?? [];
function problems(
  definition: KioskDefinition,
  module: string | null = "Leads",
  options?: PublishCheckOptions,
) {
  try {
    assertKioskPublishable(definition, module, fieldsOf, options);
    return {};
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    return error.fieldErrors;
  }
}
const link = (id: string, next: string | null = null, url = "https://site.example.test/") =>
  act(id, { kind: "open_link", label: "Open", url }, next);

describe("names", () => {
  it("makes an API name out of any name", () => {
    expect(apiNameOf("Deneme Ekranı 1")).toBe("Deneme_Ekran_1");
    expect(apiNameOf("  9. Şube / Çağrı!  ")).toBe("Sube_Cagr");
    expect(apiNameOf("???")).toBe("");
    expect(apiNameOf("a".repeat(80))).toHaveLength(50);
  });
});

describe("lines", () => {
  it("can be moved for every kind of element", () => {
    const elements: KioskElement[] = [
      screen("s", "x"),
      decision("d", [{ field: "user.name", comparator: "equal", value: "a", next: "x" }], "x"),
      act("a", { kind: "open_link", label: "l", url: "u" }, "x", { next: "x" }),
      loop("l", { kind: "fixed", count: 2 }, "x", "x"),
    ];
    for (const element of elements)
      for (const { id } of outletsOf(element)) {
        const moved = outletsOf(withOutlet(element, id, "y"));
        expect(moved.filter(({ to }) => to === "y").map((outlet) => outlet.id)).toEqual([id]);
      }
  });
});

describe("publishing", () => {
  it("takes a complete kiosk", () => {
    const definition = kiosk(
      screen("s1", "d1", [
        { kind: "text", id: "t1", text: "Call ${current.Last_Name}" },
        input("i1", { required: true }),
        input("n1", { type: "integer" }),
      ]),
      decision("d1", [{ field: "input.i1", comparator: "contains", value: "a", next: "l1" }]),
      loop("l1", { kind: "value", ref: "input.n1" }, "a1", "a2"),
      act(
        "a1",
        { kind: "note", target: "current", title: "", text: "${loop.l1.round}: ${input.i1}" },
        "l1",
      ),
      act("a2", {
        kind: "update",
        target: "current",
        fields: [{ field: "Description", value: ref("input.i1") }],
      }),
    );
    expect(problems(parseKiosk(definition))).toEqual({});
  });

  it("names what is missing", () => {
    expect(problems(kiosk())).toEqual({ start: ["start"] });
    expect(problems(kiosk(screen("s1", null, [], [])))).toEqual({ "elements.s1": ["buttons"] });
    expect(problems(kiosk(link("a1", "gone")))).toEqual({ "elements.a1": ["target"] });
    expect(problems(kiosk(link("a1", null, "javascript:alert(1)")))).toEqual({
      "elements.a1": ["link"],
    });
    expect(problems(kiosk(link("a1", null, "https://${input.no}/")))).toHaveProperty([
      "elements.a1",
    ]);
    expect(problems(kiosk(screen("s1", null, [input("i1", { type: "picklist" })])))).toEqual({
      "elements.s1.i1": ["options"],
    });
    expect(
      problems(kiosk(screen("s1", null, [input("i1", { readOnly: true, required: true })]))),
    ).toEqual({ "elements.s1.i1": ["read_only_required"] });
  });

  it("refuses fields and values that do not fit", () => {
    const update = (field: string, value: ReturnType<typeof fixed> | ReturnType<typeof ref>) =>
      problems(kiosk(act("a1", { kind: "update", target: "current", fields: [{ field, value }] })));
    expect(update("Gone", fixed("x"))).toEqual({ "elements.a1.Gone": ["field"] });
    expect(update("Created_Time", fixed("x"))).toEqual({ "elements.a1.Created_Time": ["field"] });
    expect(update("Lead_Status", fixed("Nonsense"))).toEqual({
      "elements.a1.Lead_Status": ["value"],
    });
    expect(update("Lead_Status", fixed("Contacted"))).toEqual({});
    expect(update("Company", fixed("${current.Gone}"))).toEqual({
      "elements.a1.Company": ["reference"],
    });
    expect(update("No_of_Employees", ref("current.Company"))).toEqual({
      "elements.a1.No_of_Employees": ["type"],
    });
    // Without a module there is no current record.
    expect(
      problems(kiosk(act("a1", { kind: "add_tags", target: "current", tags: ["x"] })), null),
    ).toEqual({ "elements.a1": ["record"] });
  });

  it("asks for the required fields of a new record", () => {
    const create = (fields: { field: string; value: ReturnType<typeof fixed> }[]) =>
      problems(kiosk(act("a1", { kind: "create", module: "Contacts", fields, parent: null })));
    expect(create([])).toEqual({ "elements.a1": ["required_fields"] });
    expect(create([{ field: "Last_Name", value: fixed("Kaya") }])).toEqual({});
  });
});

describe("endings", () => {
  it("refuses a way back without a loop", () => {
    expect(problems(kiosk(screen("s1", "s2"), screen("s2", "s1")))).toEqual({
      "elements.s2": ["endless"],
    });
    expect(problems(kiosk(link("a1", "a1")))).toEqual({ "elements.a1": ["endless"] });
  });

  it("takes the way back of a loop, and a loop inside a loop", () => {
    const twice = { kind: "fixed", count: 2 } as const;
    expect(problems(kiosk(loop("l1", twice, "a1"), link("a1", "l1")))).toEqual({});
    expect(
      problems(kiosk(loop("l1", twice, "l2"), loop("l2", twice, "a1", "l1"), link("a1", "l2"))),
    ).toEqual({});
  });

  it("refuses three loops inside each other, one that never comes back and one without a body", () => {
    const twice = { kind: "fixed", count: 2 } as const;
    expect(
      problems(
        kiosk(
          loop("l1", twice, "l2"),
          loop("l2", twice, "l3", "l1"),
          loop("l3", twice, "a1", "l2"),
          link("a1", "l3"),
        ),
      ),
    ).toEqual({ "elements.l3": ["nesting"] });
    expect(problems(kiosk(loop("l1", twice, "a1"), link("a1")))).toEqual({
      "elements.l1": ["loop_open"],
    });
    expect(problems(kiosk(loop("l1", twice, null)))).toEqual({ "elements.l1": ["loop_empty"] });
  });

  it("knows what belongs to a round", () => {
    const definition = kiosk(
      loop("l1", { kind: "fixed", count: 2 }, "s1", "a2"),
      screen(
        "s1",
        null,
        [],
        [
          { id: "again", label: "Again", style: "primary", next: "a1" },
          { id: "stop", label: "Stop", style: "secondary", next: "a2" },
        ],
      ),
      link("a1", "l1"),
      link("a2"),
    );
    expect([...loopBody(definition, definition.elements[0] as never)].sort()).toEqual(["a1", "s1"]);
  });
});

describe("form", () => {
  it("keeps an unfinished draft but not a broken one", () => {
    expect(() => parseKiosk(kiosk(screen("s1", null, [], [])))).not.toThrow();
    expect(() => parseKiosk({ start: null, elements: [{ kind: "robot" }] })).toThrow(
      ValidationError,
    );
    expect(() => parseKiosk(kiosk(screen("s1", null), screen("s1", null)))).toThrow(
      ValidationError,
    );
    const many = Array.from({ length: 21 }, (_, index) => input(`i${index}`));
    expect(() => parseKiosk(kiosk(screen("s1", null, many)))).toThrow(ValidationError);
    const button = (id: string) => ({ id, label: id, style: "primary", next: null }) as const;
    expect(() =>
      parseKiosk(kiosk(screen("s1", null, [], ["a", "b", "c", "d", "e"].map(button)))),
    ).toThrow(ValidationError);
  });

  it("names every value it can use", () => {
    const names = kioskReferences(
      kiosk(
        screen("s1", "l1", [
          input("i1"),
          {
            kind: "records",
            id: "r1",
            label: "People",
            module: "Contacts",
            criteria: null,
            columns: ["Last_Name"],
            choose: "many",
            required: false,
          },
        ]),
        loop("l1", { kind: "records", item: "r1" }, null),
        act("a1", { kind: "create", module: "Tasks", fields: [], parent: null }),
      ),
      "Leads",
      fieldsOf,
    ).map(({ apiName }) => apiName);
    expect(names).toEqual(
      expect.arrayContaining([
        "input.i1",
        "current.Company",
        "records.r1.count",
        "loop.l1.Last_Name",
        "loop.l1.round",
        "created.a1.Subject",
        "user.id",
      ]),
    );
    // Several records have no single value.
    expect(names).not.toContain("records.r1.Last_Name");
  });
});

describe("values", () => {
  it("make a moment out of a day by the clock of the person", async () => {
    const definition = kiosk(screen("ask", null, [input("day", { type: "date" })]));
    const moment = { apiName: "When", label: "When", dataType: "datetime" } as FieldDefinition;
    for (const [timeZone, expected] of [
      ["Europe/Istanbul", "2026-11-10T21:00:00Z"],
      ["America/Los_Angeles", "2026-11-11T08:00:00Z"],
    ] as const) {
      const values = new KioskValues({
        ctx: { ...testOrg(), timeZone },
        ...{ definition, current: null, service, element: "ask", now: new Date() },
        state: { ...newState(null), inputs: { day: "2026-11-11" } },
        people: async () => new Map(),
      });
      expect(await values.value(ref("input.day"), moment)).toBe(expected);
    }
  });

  it("evaluates is_empty and is_not_empty for file inputs and converts waited function results", async () => {
    const definition = kiosk(
      screen("s1", "a1", [input("f1", { type: "file" })]),
      act("a1", { kind: "function", functionId: "fn-1", arguments: [], wait: true }),
    );
    const makeValues = (inputs: Record<string, unknown>, functions: Record<string, unknown>) =>
      new KioskValues({
        ctx: testOrg(),
        definition,
        current: null,
        service,
        element: "d1",
        now: new Date(),
        state: { ...newState(null), inputs: inputs as never, functions },
        people: async () => new Map(),
      });
    const empty = {
      pattern: "1",
      rows: [{ field: "input.f1", comparator: "is_empty", value: null }],
    };
    const filled = {
      pattern: "1",
      rows: [{ field: "input.f1", comparator: "is_not_empty", value: null }],
    };
    expect(await makeValues({ f1: null }, {}).meets(empty as never)).toBe(true);
    expect(await makeValues({ f1: [] }, {}).meets(empty as never)).toBe(true);
    expect(
      await makeValues(
        { f1: [{ id: "file-1", name: "a.pdf", size: 10, type: "application/pdf" }] },
        {},
      ).meets(filled as never),
    ).toBe(true);
    expect(await makeValues({ f1: null }, {}).meets(filled as never)).toBe(false);

    const withFn = makeValues({}, { a1: 42 });
    const count = {
      apiName: "No_of_Employees",
      label: "Count",
      dataType: "integer",
    } as FieldDefinition;
    expect(await withFn.value(ref("function.a1"), count)).toBe(42);
    const amount: FieldDefinition = { ...count, apiName: "Amount", dataType: "currency" };
    await expect(
      makeValues({}, { a1: "1234567890123456.99" }).value(ref("function.a1"), amount),
    ).rejects.toMatchObject({
      fieldErrors: { Amount: ["This number is too large to store accurately."] },
    });
    expect(await makeValues({}, { a1: "12.50" }).value(ref("function.a1"), amount)).toBe(12.5);

    expect(
      await withFn.meets({
        pattern: "1",
        rows: [{ field: "function.a1", comparator: "equal", value: "42" }],
      } as never),
    ).toBe(true);
  });
});

describe("file input, function and convert validation", () => {
  const fnOk: KioskFunctionInfo = {
    id: "00000000-0000-4000-8000-0000000000a1",
    name: "Score",
    arguments: [
      { name: "company", type: "string", value: null },
      { name: "lead", type: "record", value: null },
      { name: "count", type: "number", value: 1 },
    ],
    enabled: true,
  };
  const fnDisabled: KioskFunctionInfo = {
    ...fnOk,
    id: "00000000-0000-4000-8000-0000000000a2",
    enabled: false,
  };
  const fns = new Map([
    [fnOk.id, fnOk],
    [fnDisabled.id, fnDisabled],
  ]);

  it("caps file inputs at 5 or the bound field limit and enforces equal type and emptiness criteria", () => {
    const unbound = inputField(input("f1", { type: "file" }), "f1", fieldsOf);
    expect(unbound).toMatchObject({ dataType: "fileupload", upload: { maxFiles: 5 } });
    const boundFile = inputField(
      input("f2", { type: "file", bind: { module: "Leads", field: "Brochure" } }),
      "f2",
      fieldsOf,
    );
    expect(boundFile).toMatchObject({ dataType: "fileupload", upload: { maxFiles: 2 } });
    const boundImage = inputField(
      input("f3", { type: "file", bind: { module: "Leads", field: "Photo" } }),
      "f3",
      fieldsOf,
    );
    // Photo allows 8 images, capped at 5 on kiosk screens.
    expect(boundImage).toMatchObject({ dataType: "imageupload", upload: { maxFiles: 5 } });

    expect(fits(unbound, fileField("Resume", "fileupload", 5))).toBe(true);
    expect(fits(unbound, fileField("Avatar", "imageupload", 3))).toBe(false);
    expect(fits(boundImage, fileField("Avatar", "imageupload", 3))).toBe(true);
    expect(fits(boundImage, fileField("Resume", "fileupload", 5))).toBe(false);
    expect(fits(unbound, { apiName: "Company", dataType: "text" } as FieldDefinition)).toBe(false);

    // Valid: write file to fileupload, image to imageupload, and check is_not_empty in decision.
    expect(
      problems(
        parseKiosk(
          kiosk(
            screen("s1", "d1", [
              input("f1", { type: "file" }),
              input("p1", { type: "file", bind: { module: "Leads", field: "Photo" } }),
            ]),
            decision(
              "d1",
              [{ field: "input.f1", comparator: "is_not_empty", value: null, next: "a1" }],
              null,
            ),
            act("a1", {
              kind: "update",
              target: "current",
              fields: [
                { field: "Brochure", value: ref("input.f1") },
                { field: "Photo", value: ref("input.p1") },
              ],
            }),
          ),
        ),
      ),
    ).toEqual({});

    // Invalid: file in equal comparator, file to image field, fixed string to file field, bad bind.
    expect(
      problems(
        kiosk(
          screen("s1", "d1", [input("f1", { type: "file" })]),
          decision("d1", [{ field: "input.f1", comparator: "equal", value: "a.pdf", next: null }]),
        ),
      ),
    ).toEqual({ "elements.d1.b0": ["criteria"] });
    expect(
      problems(
        kiosk(
          screen("s1", "a1", [input("f1", { type: "file" })]),
          act("a1", {
            kind: "update",
            target: "current",
            fields: [{ field: "Photo", value: ref("input.f1") }],
          }),
        ),
      ),
    ).toEqual({ "elements.a1.Photo": ["type"] });
    expect(
      problems(
        kiosk(
          screen("s1", null, [
            input("f1", { type: "file", bind: { module: "Leads", field: "Company" } }),
          ]),
        ),
      ),
    ).toEqual({ "elements.s1.f1": ["field"] });
  });

  it("validates functions, disabled/deleted functions, and exposes return values only when waiting", () => {
    const valid = kiosk(
      screen("s1", "a1", [input("i1")]),
      act(
        "a1",
        {
          kind: "function",
          functionId: fnOk.id,
          arguments: [
            { name: "company", from: { kind: "ref", ref: "current.Company" } },
            { name: "lead", from: { kind: "record", target: "current" } },
            { name: "count", from: { kind: "value", value: 3 } },
          ],
          wait: true,
        },
        "a2",
      ),
      act("a2", {
        kind: "update",
        target: "current",
        fields: [{ field: "Description", value: ref("function.a1") }],
      }),
    );
    expect(problems(parseKiosk(valid), "Leads", { functions: fns })).toEqual({});

    // Without wait, function.a1 is not referable.
    const noWait = kiosk(
      act("a1", { kind: "function", functionId: fnOk.id, arguments: [], wait: false }, "a2"),
      act("a2", {
        kind: "update",
        target: "current",
        fields: [{ field: "Description", value: ref("function.a1") }],
      }),
    );
    expect(problems(noWait, "Leads", { functions: fns })).toEqual({
      "elements.a2.Description": ["reference"],
    });

    // Disabled and deleted functions fail validation before publishing.
    expect(
      problems(
        kiosk(
          act("a1", { kind: "function", functionId: fnDisabled.id, arguments: [], wait: false }),
        ),
        "Leads",
        { functions: fns },
      ),
    ).toEqual({ "elements.a1": ["function_gone"] });
    expect(
      problems(
        kiosk(
          act("a1", { kind: "function", functionId: "missing-id", arguments: [], wait: false }),
        ),
        "Leads",
        { functions: fns },
      ),
    ).toEqual({ "elements.a1": ["function_gone"] });
    expect(
      problems(
        kiosk(
          act("a1", {
            kind: "function",
            functionId: fnOk.id,
            arguments: [{ name: "count", from: { kind: "value", value: "not-a-number" } }],
            wait: false,
          }),
        ),
        "Leads",
        { functions: fns },
      ),
    ).toEqual({ "elements.a1.count": ["type"] });
  });

  it("validates convert actions for Leads only and exposes created contact, account and deal", () => {
    const withDeal = kiosk(
      act(
        "c1",
        {
          kind: "convert",
          target: "current",
          owner: ref("user.id"),
          deal: {
            module: "Deals",
            fields: {
              Deal_Name: ref("current.Company"),
              Closing_Date: { kind: "days", days: 14 },
              Stage: fixed("Qualification"),
            },
          },
        },
        "u1",
      ),
      act(
        "u1",
        {
          kind: "update",
          target: "created.c1_contact",
          fields: [{ field: "Description", value: fixed("Converted") }],
        },
        "o1",
      ),
      act("o1", { kind: "open_record", target: "created.c1_deal" }),
    );
    expect(problems(parseKiosk(withDeal), "Leads")).toEqual({});
    expect(recordSources(withDeal, "Leads").map((s) => [s.ref, s.module])).toEqual([
      ["current", "Leads"],
      ["created.c1_contact", "Contacts"],
      ["created.c1_account", "Accounts"],
      ["created.c1_deal", "Deals"],
    ]);

    // Non-Leads module is refused.
    expect(
      problems(
        kiosk(act("c1", { kind: "convert", target: "current", owner: null, deal: null })),
        "Contacts",
      ),
    ).toEqual({ "elements.c1": ["leads_only"] });
    // Without deal, created.c1_deal does not exist.
    expect(
      problems(
        kiosk(
          act("c1", { kind: "convert", target: "current", owner: null, deal: null }, "o1"),
          act("o1", { kind: "open_record", target: "created.c1_deal" }),
        ),
        "Leads",
      ),
    ).toEqual({ "elements.o1": ["record"] });
  });

  it("tracks kiosk references in sandbox change sets and organization copy", () => {
    const fnId = "00000000-0000-4000-8000-0000000000f1";
    const ownerId = "00000000-0000-4000-8000-0000000000b1";
    const receiverOwner = "00000000-0000-4000-8000-0000000000c1";
    const fnItem: Item = {
      kind: "function",
      key: fnId,
      module: null,
      name: "Score",
      value: { row: { id: fnId, api_name: "score", name: "Score", category: "standalone" } },
    };
    const kioskDef = kiosk(
      screen("s1", "a1", [
        input("f1", { type: "file", bind: { module: "CustomModule1", field: "Doc" } }),
      ]),
      act(
        "a1",
        {
          kind: "function",
          functionId: fnId,
          arguments: [{ name: "api_key", from: { kind: "value", value: "top-secret-key" } }],
          wait: true,
        },
        "c1",
      ),
      act("c1", {
        kind: "convert",
        target: "current",
        owner: fixed(ownerId),
        deal: null,
      }),
    );
    const kioskItem: Item = {
      kind: "kiosk",
      key: "00000000-0000-4000-8000-0000000000k1",
      module: "Leads",
      name: "Convert flow",
      value: {
        row: {
          id: "00000000-0000-4000-8000-0000000000k1",
          api_name: "Convert_flow",
          published: kioskDef,
        },
      },
    };

    // Sandbox change set: adding kiosk requires the new function.
    const added = compare({
      baseline: new Map(),
      sandbox: new Map([
        [`function/${fnId}`, fnItem],
        [`kiosk/${kioskItem.key}`, kioskItem],
      ]),
      production: new Map(),
      salt: "salt",
      pages: null,
    });
    expect(added.find((c) => c.kind === "kiosk")?.needs).toContain(`function/${fnId}`);

    // Deleting a function still used by a production kiosk reports an obstacle.
    const removed = compare({
      baseline: new Map([[`function/${fnId}`, "old"]]),
      sandbox: new Map([[`kiosk/${kioskItem.key}`, kioskItem]]),
      production: new Map([
        [`function/${fnId}`, fnItem],
        [`kiosk/${kioskItem.key}`, kioskItem],
      ]),
      salt: "salt",
      pages: null,
    });
    expect(removed.find((c) => c.kind === "function")?.obstacles).toEqual([
      { reason: "inUse", items: ["Convert flow"] },
    ]);

    // Organization copy masks secret function args, preserves functionId, maps owner and made module.
    const madeModule: Item = {
      kind: "module",
      key: "CustomModule1",
      module: "CustomModule1",
      name: "Projects",
      value: { names: null, hidden: false },
    };
    const packed = pack(
      new Map([
        [`module/CustomModule1`, madeModule],
        [`function/${fnId}`, fnItem],
        [`kiosk/${kioskItem.key}`, kioskItem],
      ]),
      "salt",
      new Set([ownerId]),
      new Set(),
    );
    const packedKiosk = JSON.stringify(packed.items.find((i) => i.kind === "kiosk"));
    expect(packedKiosk).not.toContain("top-secret-key");
    expect(packedKiosk).toContain(fnId);
    const unpacked = unpack(packed.items, {
      items: new Map(),
      ownerId: receiverOwner,
      profiles: new Set(),
      roles: new Set(),
      moduleNumbers: [4],
    });
    const finalKiosk = JSON.stringify(unpacked.put.find((i) => i.kind === "kiosk"));
    expect(finalKiosk).toContain(fnId);
    expect(finalKiosk).toContain(receiverOwner);
    expect(finalKiosk).toContain("CustomModule5");
  });
});
