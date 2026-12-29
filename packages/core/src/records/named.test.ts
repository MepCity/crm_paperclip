import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../access";
import { NAME_ORDER_IDS, type NameOrder, type NameSort } from "../format";
import type { OrgContext } from "../tenancy/types";
import { writeRecordsCsv } from "../transfer/export";
import { DEFAULT_TRANSFER_LIMITS } from "../transfer/service";
import type { FieldValue, ListQuery, RecordData } from "./contract";
import { createFixtureRecordService, type FixtureRecordServiceOptions } from "./fixture";
import { namedRecords } from "./named";

function reader(orgId: string, nameOrder: NameOrder | null, nameSort: NameSort | null = null) {
  const format = { datePattern: null, clock: null, numberFormat: null, nameOrder, nameSort };
  return namedRecords(
    createFixtureRecordService(
      { orgId, orgSlug: orgId, orgName: orgId, userId: "reader", role: "admin", format },
      { system: true },
    ),
  );
}

describe("names of which the reader may not see a part", () => {
  const people = [
    ["Zeynep", "Kaya"],
    ["Ada", "Kaya"],
    ["Mert", "Aksoy"],
  ] as const;
  const setup = async (hidden: string, nameOrder: NameOrder | null = null) => {
    const orgId = randomUUID();
    const owner = reader(orgId, null);
    const ids: string[] = [];
    for (const [first, last] of people)
      ids.push(
        (await owner.create("Contacts", { First_Name: first, Last_Name: last, Department: "Own" }))
          .id,
      );
    const task = await owner.create("Tasks", {
      Subject: "Call",
      Who_Id: { module: "Contacts", id: ids[0] ?? "" },
    });
    const ctx: OrgContext = {
      ...{ orgId, orgSlug: orgId, orgName: orgId, userId: "limited", role: "member" },
      format: { datePattern: null, clock: null, numberFormat: null, nameOrder, nameSort: null },
    };
    const options: FixtureRecordServiceOptions = {
      access: async () =>
        buildAccessSnapshot({
          ...{ orgId, userId: "limited", version: 1, roles: [] },
          fieldRows: [{ module: "Contacts", field: hidden, access: "hidden" }],
          profile: { id: "profile", kind: "standard", permissions: standardPermissions() },
          ...{ members: [], groupMembers: [], rules: [] },
          defaults: ["Contacts", "Tasks"].map((module) => ({ module, level: "public_read" })),
        }),
    };
    const limited = createFixtureRecordService(ctx, options);
    const own = { field: "Department", comparator: "equal", value: "Own" } as const;
    const list = async (module: string, query: Partial<ListQuery> = {}) =>
      (
        await namedRecords(limited).list(module, {
          viewId: (await limited.listViews(module)).find(({ isDefault }) => isDefault)?.id ?? "",
          page: 1,
          perPage: 100,
          ...(module === "Contacts" && !query.filters ? { filters: own } : {}),
          ...query,
        })
      ).records;
    return { owner, limited, shown: namedRecords(limited), ids, task, list };
  };
  const nameOf = ({ fields }: RecordData) => fields.Full_Name;

  it.each([null, ...NAME_ORDER_IDS])(
    "shows only the other parts, in the order %s",
    async (order) => {
      const { shown, limited, ids, task, list } = await setup("First_Name", order);
      const id = ids[0] ?? "";
      for (const service of [shown, limited]) {
        expect((await service.get("Contacts", id)).fields.Full_Name).toBe("Kaya");
        expect((await service.get("Tasks", task.id)).fields.Who_Id).toMatchObject({ name: "Kaya" });
      }
      expect((await list("Contacts")).map(nameOf).sort()).toEqual(["Aksoy", "Kaya", "Kaya"]);
      const rows = await list("Contacts", { sort: { field: "Full_Name", order: "asc" } });
      expect(JSON.stringify(rows)).not.toMatch(/Zeynep|Ada|Mert/);
    },
  );

  it("keeps the salutation out when that is hidden", async () => {
    const { owner, shown } = await setup("Salutation");
    const { id } = await owner.create("Contacts", {
      Salutation: "Dr.",
      First_Name: "Ada",
      Last_Name: "Lovelace",
    });
    expect((await shown.get("Contacts", id)).fields.Full_Name).toBe("Ada Lovelace");
  });

  it("neither finds, compares nor orders by the hidden part", async () => {
    const { owner, limited, task, list, ids } = await setup("First_Name");
    expect(await list("Contacts", { search: "Zeynep" })).toEqual([]);
    expect(await list("Contacts", { search: "Kaya" })).toHaveLength(2);
    const where = (
      field: string,
      comparator: "equal" | "contains" | "starts_with",
      value: string,
    ) => ({ filters: { field, comparator, value } }) as const;
    expect(await list("Contacts", where("Full_Name", "contains", "Zeynep"))).toEqual([]);
    expect(await list("Contacts", where("Full_Name", "equal", "Zeynep Kaya"))).toEqual([]);
    expect(await list("Contacts", where("Full_Name", "equal", "Kaya"))).toHaveLength(2);
    const all = { page: 1, perPage: 100, viewId: "all-tasks" };
    const { records: known } = await owner.list("Tasks", {
      ...all,
      ...where("Who_Id", "equal", "Zeynep Kaya"),
    });
    expect(known.map(({ id }) => id)).toEqual([task.id]);
    expect(await list("Tasks", where("Who_Id", "equal", "Zeynep Kaya"))).toEqual([]);
    expect((await list("Tasks", where("Who_Id", "equal", "Kaya"))).map(({ id }) => id)).toEqual([
      task.id,
    ]);
    for (const text of ["Zeynep", "Mert"])
      expect(
        (await limited.search({ text, modules: ["Contacts", "Tasks"] })).flatMap(
          ({ records }) => records,
        ),
      ).toEqual([]);
    // Two people with the same last name keep the order that any equal names have.
    const order = async (field: string) =>
      (await list("Contacts", { sort: { field, order: "asc" } })).map(({ id }) => id);
    expect(await order("Full_Name")).toEqual(await order("Last_Name"));
    expect(ids).toHaveLength(3);
  });

  it("leaves the hidden part out of the timeline and of files", async () => {
    const { owner, limited, shown, ids, task } = await setup("First_Name");
    const id = ids[1] ?? "";
    await owner.update("Contacts", id, { First_Name: "Adalet", Last_Name: "Demir" });
    await owner.update("Tasks", task.id, { Who_Id: { module: "Contacts", id } });
    const lines = [
      await limited.history.list("Contacts", id, { perPage: 25 }),
      await limited.history.list("Tasks", task.id, { perPage: 25 }),
    ];
    expect(JSON.stringify(lines)).not.toMatch(/Zeynep|Ada|Mert/);
    expect(JSON.stringify(lines[1])).toContain("Demir");
    let csv = "";
    await writeRecordsCsv(
      shown,
      { module: "Contacts", ids, fields: { include: ["Full_Name"] } },
      (await shown.getModule("Contacts")).fields.filter(({ apiName }) => apiName === "Full_Name"),
      DEFAULT_TRANSFER_LIMITS,
      {},
      (text) => {
        csv += text;
        return undefined;
      },
    );
    expect(csv).toContain("Aksoy");
    expect(csv).not.toMatch(/Zeynep|Ada|Mert/);
  });
});

describe("names of people as their reader wants them", () => {
  it("reorders the name of a record and of the people it links to, and stores nothing", async () => {
    const orgId = "named-order";
    const usual = reader(orgId, null);
    const contact = await usual.create("Contacts", {
      Salutation: "Dr.",
      First_Name: "Ada",
      Last_Name: "Lovelace",
    });
    const task = await usual.create("Tasks", {
      Subject: "Call back",
      Who_Id: { module: "Contacts", id: contact.id },
    });
    expect(contact.fields.Full_Name).toBe("Dr. Ada Lovelace");
    const turned = reader(orgId, "last-first-salutation");
    expect((await turned.get("Contacts", contact.id)).fields.Full_Name).toBe("Lovelace Ada Dr.");
    expect((await turned.get("Tasks", task.id)).fields.Who_Id).toMatchObject({
      name: "Lovelace Ada Dr.",
    });
    const scanned = await turned.scan("Contacts", { ids: new Set([contact.id]) });
    expect([...scanned].map((record) => record?.fields.Full_Name)).toEqual(["Lovelace Ada Dr."]);
    const changed = await turned.update("Contacts", contact.id, { First_Name: "Augusta Ada" });
    expect(changed.fields.Full_Name).toBe("Lovelace Augusta Ada Dr.");
    expect((await usual.get("Contacts", contact.id)).fields.Full_Name).toBe(
      "Dr. Augusta Ada Lovelace",
    );
  });

  it("keeps the order across pages, with Turkish letters and for several readers at once", async () => {
    const orgId = "named-pages";
    const usual = reader(orgId, null);
    const people = [
      ["Zeki", "Çelik"],
      ["Işık", "Cömert"],
      ["Ali", "Şahin"],
      ["İpek", "Ilgaz"],
      ["Çağla", "Iğdır"],
      ["Cem", "İnce"],
    ];
    for (let index = 0; index < 12; index++)
      await usual.create("Contacts", {
        First_Name: people[index % 6]?.[0] ?? "",
        Last_Name: people[index % 6]?.[1] ?? "",
        Department: "Paged",
      });
    const walk = async (service: typeof usual) => {
      const view = (await service.listViews("Contacts"))[0];
      const names: unknown[] = [];
      for (const page of [1, 2]) {
        const { records } = await service.list("Contacts", {
          viewId: view?.id ?? "",
          page,
          perPage: 10,
          filters: { field: "Department", comparator: "equal", value: "Paged" },
          sort: { field: "Full_Name", order: "asc" },
        });
        names.push(...records.map(({ fields }) => fields.Full_Name));
      }
      return names.filter((_, index) => index % 2 === 0);
    };
    const [first, last, shown] = await Promise.all([
      walk(usual),
      walk(reader(orgId, null, "last-first")),
      walk(reader(orgId, "last-first-salutation")),
    ]);
    const byFirst = ["Ali", "Cem", "Çağla", "Işık", "İpek", "Zeki"];
    expect(first.map((name) => String(name).split(" ")[0])).toEqual(byFirst);
    expect(last).toEqual([
      "Işık Cömert",
      "Zeki Çelik",
      "Çağla Iğdır",
      "İpek Ilgaz",
      "Cem İnce",
      "Ali Şahin",
    ]);
    // Shown the other way round, still sorted by the first name.
    expect(shown.map((name) => String(name).split(" ")[1])).toEqual(byFirst);
  });

  it("sorts full names by the first or the last name without the salutation", async () => {
    const orgId = "named-sort";
    const usual = reader(orgId, null);
    for (const [Salutation, First_Name, Last_Name] of [
      ["Mr.", "Zeki", "Acar"],
      ["Dr.", "Ali", "Zengin"],
      [null, "Mine", "Kaya"],
    ])
      await usual.create("Contacts", {
        Salutation,
        First_Name,
        Last_Name,
        Department: "Sorted",
      } as Record<string, FieldValue>);
    const names = async (service: typeof usual) => {
      const view = (await service.listViews("Contacts"))[0];
      const { records } = await service.list("Contacts", {
        viewId: view?.id ?? "",
        page: 1,
        perPage: 10,
        filters: { field: "Department", comparator: "equal", value: "Sorted" },
        sort: { field: "Full_Name", order: "asc" },
      });
      return records.map(({ fields }) => fields.Last_Name);
    };
    expect(await names(usual)).toEqual(["Zengin", "Kaya", "Acar"]);
    expect(await names(reader(orgId, null, "last-first"))).toEqual(["Acar", "Kaya", "Zengin"]);
  });

  it("sorts by a linked person as the reader sorts names", async () => {
    const orgId = "named-linked";
    const usual = reader(orgId, null);
    for (const [First_Name, Last_Name] of [
      ["Zeki", "Acar"],
      ["Ali", "Zengin"],
      ["Mine", "Kaya"],
    ] as const) {
      const { id } = await usual.create("Contacts", { First_Name, Last_Name });
      await usual.create("Tasks", {
        Subject: `Call ${Last_Name}`,
        Who_Id: { module: "Contacts", id },
      });
    }
    const subjects = async (service: typeof usual) => {
      const view = (await service.listViews("Tasks")).find(({ name }) => name === "All Tasks");
      const { records } = await service.list("Tasks", {
        viewId: view?.id ?? "",
        page: 1,
        perPage: 10,
        filters: { field: "Subject", comparator: "starts_with", value: "Call " },
        sort: { field: "Who_Id", order: "asc" },
      });
      return records.map(({ fields }) => fields.Subject);
    };
    expect(await subjects(usual)).toEqual(["Call Zengin", "Call Kaya", "Call Acar"]);
    expect(await subjects(reader(orgId, null, "last-first"))).toEqual([
      "Call Acar",
      "Call Kaya",
      "Call Zengin",
    ]);
  });

  it("keeps surnames that are salutations elsewhere in lists, records, links, search and exports", async () => {
    const service = createFixtureRecordService(
      { orgId: "named-same", orgSlug: "s", orgName: "s", userId: "u", role: "admin" },
      { system: true },
    );
    const people = [
      ["", "Sayın"],
      ["", "Bay"],
      ["Mr.", "Sayın"],
      ["", "Sayınsoy"],
    ] as const;
    for (const module of ["Leads", "Contacts"] as const)
      for (const [Salutation, Last_Name] of people) {
        const { id } = await service.create(module, {
          ...{ First_Name: "Deniz", Last_Name, ...(Salutation && { Salutation }) },
          ...(module === "Leads" && { Company: "Names" }),
        });
        const name = [Salutation, "Deniz", Last_Name].filter(Boolean).join(" ");
        const named = (records: readonly { id: string; fields: Record<string, unknown> }[] = []) =>
          records.find((record) => record.id === id)?.fields.Full_Name;
        const view = await service.listViews(module);
        const page = { viewId: view[0]?.id ?? "", page: 1, perPage: 10 };
        const search = `Deniz ${Last_Name}`;
        expect((await service.get(module, id)).fields.Full_Name).toBe(name);
        expect(named((await service.list(module, { ...page, search })).records)).toBe(name);
        const found = await service.search({ text: search, modules: [module] });
        expect(named(found[0]?.records)).toBe(name);
        if (module === "Contacts") {
          const task = await service.create("Tasks", { Subject: "Call", Who_Id: { module, id } });
          expect(task.fields.Who_Id).toMatchObject({ name });
        }
        let csv = "";
        await writeRecordsCsv(
          service,
          { module, ids: [id], fields: { include: ["Full_Name"] } },
          (await service.getModule(module)).fields.filter(({ apiName }) => apiName === "Full_Name"),
          DEFAULT_TRANSFER_LIMITS,
          {},
          (text) => {
            csv += text;
            return undefined;
          },
        );
        expect(csv).toContain(name);
      }
  });
});
