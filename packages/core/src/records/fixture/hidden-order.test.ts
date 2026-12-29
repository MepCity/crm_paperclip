import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { buildAccessSnapshot, standardPermissions } from "../../access";
import type { CustomizationCommand } from "../../customization/commands";
import { CustomizationService } from "../../customization/service";
import { addTestFields, fieldBase, type NewField } from "../../customization/test-fields";
import { ForbiddenError, ValidationError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import type { SortSpec } from "../contract";
import { createFixtureRecordService } from ".";
import { fixtureCustomizationPort } from "./metadata-projection";

type Service = ReturnType<typeof createFixtureRecordService>;
const setup = () => {
  const ctx = {
    ...{ orgId: randomUUID(), orgSlug: "o", orgName: "O", userId: "owner", role: "admin" as const },
    format: { nameSort: "first_name" },
  } as unknown as OrgContext;
  const who = { ...ctx, userId: "reader", role: "member" } as OrgContext;
  const permissions = standardPermissions();
  const accessFor = (hidden: readonly (readonly [string, string])[]) => async () =>
    buildAccessSnapshot({
      ...{ orgId: ctx.orgId, userId: "reader", version: 1, roles: [] },
      fieldRows: hidden.map(([module, field]) => ({ module, field, access: "hidden" as const })),
      profile: {
        ...{ id: "profile", kind: "standard" },
        permissions: { ...permissions, admin: { ...permissions.admin, moduleCustomization: true } },
      },
      ...{ members: [], groupMembers: [], rules: [] },
      defaults: ["Accounts", "Contacts", "Deals", "Quotes", "Products"].map((module) => ({
        module,
        level: "public_read_write" as const,
      })),
    });
  const owner = createFixtureRecordService(ctx);
  const save = async (service: CustomizationService, module: string, command: object) =>
    service.execute(
      module,
      {
        expectedRevision: (await owner.getModuleProjection(module)).revision,
        command: command as CustomizationCommand,
      },
      [(command as CustomizationCommand).type],
    );
  return {
    ...{ ctx, owner, save },
    admin: new CustomizationService(ctx, fixtureCustomizationPort(), true),
    reader: (...hidden: (readonly [string, string])[]) =>
      createFixtureRecordService(who, { access: accessFor(hidden) }),
    designer: (...hidden: (readonly [string, string])[]) =>
      new CustomizationService(
        ...([who, fixtureCustomizationPort(), true, undefined, accessFor(hidden)] as const),
      ).prepare(),
  };
};
const closing = { Stage: "Qualification", Closing_Date: "2027-01-31" };

it("finds and orders linked people by the names that their reader sees", async () => {
  const { owner, reader } = setup();
  const product = await owner.create("Products", { Product_Name: "P" });
  const ids: string[] = [];
  for (const [First_Name, Last_Name] of [
    ["Cansecret", "Ada"],
    ["Asecret", "Can"],
    ["Bsecret", "Bora"],
  ] as const)
    ids.push((await owner.create("Contacts", { First_Name, Last_Name })).id);
  await owner.links.add("Products", product.id, "Contacts", ids);
  const names = async (service: Service, query: { sort?: SortSpec; search?: string }) =>
    (await service.links.list("Products", product.id, "Contacts", query)).records.map(
      ({ fields }) => fields.Last_Name,
    );
  const sort = { field: "Full_Name", order: "asc" } as const;
  expect(await names(owner, { sort })).toEqual(["Can", "Bora", "Ada"]);
  expect(await names(owner, { search: "Bsecret" })).toEqual(["Bora"]);
  const limited = reader(["Contacts", "First_Name"]);
  expect(await names(limited, { sort })).toEqual(["Ada", "Bora", "Can"]);
  expect(await names(limited, { search: "Bsecret" })).toEqual([]);
  expect(await names(limited, { search: "Bora" })).toEqual(["Bora"]);
});

it("orders nothing by a value that would tell a hidden one, here or behind a lookup", async () => {
  const { owner, reader } = setup();
  const product = await owner.create("Products", { Product_Name: "P" });
  const account = await owner.create("Accounts", { Account_Name: "A" });
  const home = { Account_Name: { module: "Accounts", id: account.id } };
  for (const Amount of [300, 100, 200]) {
    const deal = await owner.create("Deals", {
      ...closing,
      ...home,
      Deal_Name: `D${Amount}`,
      Amount,
    });
    await owner.links.add("Products", product.id, "Deals", [deal.id]);
    await owner.create("Contact_Roles", {
      Deal: { module: "Deals", id: deal.id },
      Contact: {
        module: "Contacts",
        id: (await owner.create("Contacts", { Last_Name: `C${Amount}` })).id,
      },
    });
  }
  const view = async (module: string) => (await owner.listViews(module))[0]?.id ?? "";
  const deals = { viewId: await view("Deals"), page: 1, perPage: 10 };
  const roles = { viewId: await view("Contact_Roles"), page: 1, perPage: 10 };
  const by = (field: string) => ({ field, order: "asc" }) as const;
  const ways = (service: Service) => [
    () => service.list("Deals", { ...deals, sort: by("Expected_Revenue") }),
    () => service.links.list("Products", product.id, "Deals", { sort: by("Expected_Revenue") }),
    () => service.list("Contact_Roles", { ...roles, sort: by("Deal.Expected_Revenue") }),
  ];
  for (const way of ways(reader())) expect((await way()).records.length).toBeGreaterThan(2);
  for (const hidden of ["Amount", "Probability"])
    for (const way of ways(reader(["Deals", hidden])))
      await expect(way()).rejects.toBeInstanceOf(ForbiddenError);
});

it("neither saves nor tells an order by a value that would tell a hidden one", async () => {
  const { ctx, owner, admin, save, reader, designer } = setup();
  await addTestFields(ctx, "Accounts", [
    {
      ...{ ...fieldBase, readOnly: true, massUpdate: false },
      ...{ apiName: "Revenue", label: "Revenue", dataType: "currency" },
      rollup: {
        ...{ module: "Deals", field: "Account_Name" },
        ...{ function: "sum", aggregate: "Expected_Revenue" },
      },
    },
  ] as NewField[]);
  const { fields } = await owner.getModuleProjection("Accounts");
  const idOf = (name: string) => fields.find(({ apiName }) => apiName === name)?.id ?? "";
  await save(admin, "Accounts", {
    ...{ type: "field.patch", fieldId: idOf("Rating") },
    properties: {
      historyTracking: { enabled: true, label: "Rating History", fields: [idOf("Revenue")] },
    },
  });
  const module = "Rating_History__History";
  const account = await owner.create("Accounts", { Account_Name: "A", Rating: "Active" });
  const orders = [
    ["Accounts", "deals", "Deals", "Expected_Revenue"],
    ["Accounts", module, module, "Revenue"],
  ] as const;
  const hidden = ["Deals", "Amount"] as const;
  for (const [parent, listId, listed, field] of orders) {
    const command = {
      ...{ type: "relatedList.sort", listId, module: listed },
      sort: { field, order: "asc" },
    };
    await expect(save(await designer(hidden), parent, command)).rejects.toBeInstanceOf(
      ValidationError,
    );
    await save(await designer(), parent, command);
    const saved = async (service: Service) =>
      (await service.getModule(parent)).relatedListSorts?.[listId]?.field;
    expect(await saved(reader())).toBe(field);
    expect(await saved(reader(hidden))).toBeUndefined();
  }
  const past = {
    ...{ viewId: "all-picklist-history", page: 1, perPage: 10 },
    sort: { field: "Revenue", order: "asc" } as const,
  };
  expect((await reader().list(module, past)).records).toHaveLength(1);
  await expect(reader(hidden).list(module, past)).rejects.toBeInstanceOf(ForbiddenError);
  expect(account.id).toBeTruthy();
});
