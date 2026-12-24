// biome-ignore-all lint/suspicious/noTemplateCurlyInString: references in kiosk texts look like this
import { describe, expect, it } from "vitest";
import { testOrg, testRecords } from "../blueprints/testing";
import { ValidationError } from "../errors";
import type { FieldDefinition } from "../records/contract";
import {
  apiNameOf,
  type FieldsOf,
  type KioskDefinition,
  type KioskElement,
  kioskReferences,
  loopBody,
  outletsOf,
  withOutlet,
} from "./model";
import { act, decision, fixed, input, kiosk, loop, ref, screen } from "./testing";
import { assertKioskPublishable, parseKiosk } from "./validate";
import { KioskValues, newState } from "./values";

const service = testRecords(testOrg());
const known = new Map(
  await Promise.all(
    ["Leads", "Contacts", "Tasks"].map(
      async (name) => [name, (await service.getModule(name)).fields] as const,
    ),
  ),
);
const fieldsOf: FieldsOf = (module) => known.get(module) ?? [];
function problems(definition: KioskDefinition, module: string | null = "Leads") {
  try {
    assertKioskPublishable(definition, module, fieldsOf);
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
});
