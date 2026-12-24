import { describe, expect, it } from "vitest";
import type { NameOrder, NameSort } from "../format";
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
    const changed = await turned.update("Contacts", contact.id, { First_Name: "Augusta Ada" });
    expect(changed.fields.Full_Name).toBe("Lovelace Augusta Ada Dr.");
    expect((await usual.get("Contacts", contact.id)).fields.Full_Name).toBe(
      "Dr. Augusta Ada Lovelace",
    );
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
});
