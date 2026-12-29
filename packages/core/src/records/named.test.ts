import { describe, expect, it } from "vitest";
import type { NameOrder, NameSort } from "../format";
import { writeRecordsCsv } from "../transfer/export";
import { DEFAULT_TRANSFER_LIMITS } from "../transfer/service";
import type { FieldValue } from "./contract";
import { createFixtureRecordService } from "./fixture";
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
