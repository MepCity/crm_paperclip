import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "../access";
import { addTestFields, fieldBase, fieldOptions } from "../customization/test-fields";
import { ForbiddenError, ValidationError } from "../errors";
import type { SortSpec } from "./contract";
import { createFixtureRecordService } from "./fixture";

const people = new Map([
  ["u1", "Zeynep"],
  ["u2", "Ali"],
  ["u3", "İpek"],
]);
let ctx = { orgId: "", orgSlug: "s", orgName: "S", userId: "u1", role: "admin" as const };
type Service = ReturnType<typeof createFixtureRecordService>;
let service: Service;
const options = { userNames: async () => people, listMemberIds: async () => [...people.keys()] };

beforeEach(() => {
  ctx = { ...ctx, orgId: randomUUID() };
  service = createFixtureRecordService(ctx, options);
});

describe("the order of a column", () => {
  it.each([
    // Longer numbers than a double holds, and options that are in no alphabetical order.
    ["Serial", ["-12", "9", "10", "90071992547409931", "90071992547409932"]],
    ["Choice", ["zero", "low", "high"]],
    ["Engineer", ["u2", "u3", "u1"]],
  ])("is the same in a list and in both kinds of linked lists: %s", async (field, values) => {
    await addTestFields(ctx, "Products", [
      { ...fieldBase, apiName: "Serial", label: "Serial", dataType: "bigint" },
      {
        ...{ ...fieldBase, apiName: "Choice", label: "Choice", dataType: "picklist" },
        picklist: fieldOptions("zero", "low", "high"),
      },
      { ...fieldBase, apiName: "Engineer", label: "Engineer", dataType: "ownerlookup" },
      {
        ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true, relatedLabel: "Made by" },
        ...{ apiName: "Makers", label: "Makers", dataType: "multiselectlookup" },
        lookup: { module: "Accounts" },
      },
    ]);
    const account = await service.create("Accounts", { Account_Name: "A" });
    const makers = [{ module: "Accounts", id: account.id }];
    const importer = createFixtureRecordService(ctx, { ...options, system: true });
    const ids: string[] = [];
    for (const [index, value] of [...values].reverse().entries())
      ids.push(
        (
          await importer.create("Products", {
            ...{ Product_Name: `P${index}`, Makers: makers, [field]: value },
          })
        ).id,
      );
    await service.create("Products", { Product_Name: "None", Makers: makers });
    await service.links.add("Accounts", account.id, "Products", ids);
    const view = (await service.listViews("Products")).find(({ isDefault }) => isDefault);
    const sorted = async (sort: SortSpec) => {
      const lists = [
        await service.list("Products", { viewId: view?.id ?? "", page: 1, perPage: 10, sort }),
        await service.links.list("Accounts", account.id, "Products.Makers", { sort }),
        await service.links.list("Accounts", account.id, "Products", { sort }),
      ];
      return lists.map(({ records }) =>
        records.flatMap((row) => {
          const value = row.fields[field];
          return value === null || value === undefined ? [] : [String(value)];
        }),
      );
    };
    expect(await sorted({ field, order: "asc" })).toEqual([values, values, values]);
    const down = [...values].reverse();
    expect(await sorted({ field, order: "desc" })).toEqual([down, down, down]);
  });
});

/** Values that a field takes although they are in no list of options. */
it("puts texts that are no option after the options, in their own order", async () => {
  for (const state of ["TR-35", "TR-06", "TR-16", null])
    await service.create("Contacts", { Last_Name: "Statewise", Mailing_State: state });
  const view = (await service.listViews("Contacts")).find(({ isDefault }) => isDefault);
  const { fields } = await service.getModule("Contacts");
  const [first] = fields.find(({ apiName }) => apiName === "Mailing_State")?.picklist ?? [];
  if (first)
    await service.create("Contacts", { Last_Name: "Statewise", Mailing_State: first.storedValue });
  const states = async (order: "asc" | "desc") => {
    const sort = { field: "Mailing_State", order };
    const query = { viewId: view?.id ?? "", page: 1, perPage: 10, search: "Statewise", sort };
    return (await service.list("Contacts", query)).records.map((row) => row.fields.Mailing_State);
  };
  const up = [...(first ? [first.storedValue] : []), "TR-06", "TR-16", "TR-35"];
  expect(await states("asc")).toEqual([...up, null]);
  expect(await states("desc")).toEqual([...up.toReversed(), null]);
});

it("reaches through a lookup in lists of linked records too", async () => {
  await addTestFields(ctx, "Contacts", [
    {
      ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true, relatedLabel: "Used by" },
      ...{ apiName: "Uses", label: "Uses", dataType: "multiselectlookup" },
      lookup: { module: "Products" },
    },
  ]);
  const product = await service.create("Products", { Product_Name: "P" });
  const ids: string[] = [];
  for (const Phone of ["3", "1", "2"]) {
    const account = await service.create("Accounts", { Account_Name: `A${Phone}`, Phone });
    const contact = await service.create("Contacts", {
      ...{ Last_Name: Phone, Uses: [{ module: "Products", id: product.id }] },
      Account_Name: { module: "Accounts", id: account.id },
    });
    ids.push(contact.id);
  }
  await service.links.add("Products", product.id, "Contacts", ids);
  const sort = { field: "Account_Name.Phone", order: "asc" } as const;
  for (const list of ["Contacts", "Contacts.Uses"]) {
    const { records } = await service.links.list("Products", product.id, list, { sort });
    expect(records.map((row) => row.fields.Last_Name)).toEqual(["1", "2", "3"]);
    const wrong = { ...sort, field: "Account_Name.Nothing" };
    await expect(
      service.links.list("Products", product.id, list, { sort: wrong }),
    ).rejects.toBeInstanceOf(ValidationError);
  }
});

describe("an order by a field of the record that a lookup leads to", () => {
  const roles = async () => {
    const account = await service.create("Accounts", { Account_Name: "Home" });
    const deal = await service.create("Deals", {
      ...{ Deal_Name: "D", Stage: "Qualification", Closing_Date: "2026-12-30" },
      Account_Name: { module: "Accounts", id: account.id },
    });
    for (const [Last_Name, Email, company] of [
      ["Bora", "c@x.example", "Alfa"],
      ["Can", "a@x.example", "Gama"],
      ["Ada", "b@x.example", "Beta"],
    ] as const) {
      const owner = await service.create("Accounts", { Account_Name: company });
      const contact = await service.create("Contacts", {
        ...{ Last_Name, Email, Account_Name: { module: "Accounts", id: owner.id } },
      });
      await service.create("Contact_Roles", {
        Deal: { module: "Deals", id: deal.id },
        Contact: { module: "Contacts", id: contact.id },
      });
    }
    return deal.id;
  };
  const names = async (reader: Service, deal: string, sort: SortSpec) =>
    (
      await reader.list("Contact_Roles", {
        ...{ viewId: "all-contact-roles", page: 1, perPage: 10, sort },
        filters: { field: "Deal", comparator: "equal", value: deal },
      })
    ).records.map((row) => (row.fields.Contact as { name?: string }).name);

  it("goes by what the reader sees there", async () => {
    const deal = await roles();
    expect(await names(service, deal, { field: "Contact", order: "asc" })).toEqual([
      ...["Ada", "Bora", "Can"],
    ]);
    expect(await names(service, deal, { field: "Contact.Email", order: "asc" })).toEqual([
      ...["Can", "Ada", "Bora"],
    ]);
    expect(await names(service, deal, { field: "Contact.Account_Name", order: "desc" })).toEqual([
      ...["Can", "Ada", "Bora"],
    ]);
    for (const field of ["Contact.Nothing", "Contact.Account_Name.Phone", "Deal_Name.Email"])
      await expect(names(service, deal, { field, order: "asc" })).rejects.toBeInstanceOf(
        ValidationError,
      );
  });

  it("is refused for a field that is hidden there", async () => {
    const deal = await roles();
    const data: AccessData = {
      ...{ orgId: ctx.orgId, userId: "u2", version: 1, groupMembers: [], rules: [] },
      profile: { id: "p", kind: "standard", permissions: standardPermissions() },
      fieldRows: [{ module: "Contacts", field: "Email", access: "hidden" }],
      roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
      members: [{ userId: "u2", roleId: "r", profileId: "p" }],
      defaults: ["Deals", "Contacts", "Accounts"].map((module) => ({
        module,
        level: "public_read" as const,
      })),
    };
    const reader = createFixtureRecordService(
      { ...ctx, userId: "u2" },
      { ...options, access: async () => buildAccessSnapshot(data) },
    );
    expect(await names(reader, deal, { field: "Contact.Phone", order: "asc" })).toHaveLength(3);
    await expect(
      names(reader, deal, { field: "Contact.Email", order: "asc" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
