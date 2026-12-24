import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { AccessData, DefaultAccess } from "../../access";
import { buildAccessSnapshot, standardPermissions } from "../../access";
import { ForbiddenError, ValidationError } from "../../errors";
import type { RecordInput, RecordService, RelatedModuleFilter } from "../contract";
import {
  eventsRecordServiceContractModule,
  invoicesRecordServiceContractModule,
  quotesRecordServiceContractModule,
} from "../contract-suite-module";
import { EMAIL_FILTER_MODULES } from "../outside-filters";
import { relatedFilterRelations, relatedFilterRows } from "../related-module-filters";
import { createFixtureRecordService } from "./index";
import { fixtureModules } from "./registry";

const context = (orgId: string, userId: string) => ({
  orgId,
  orgSlug: "related-relations",
  orgName: "Synthetic",
  userId,
  role: "member" as const,
});

async function filtered(
  service: RecordService,
  module: string,
  row: Partial<RelatedModuleFilter> & Pick<RelatedModuleFilter, "module">,
  ids: readonly string[],
) {
  const viewId = (await service.listViews(module)).find((view) => view.isDefault)?.id ?? "";
  const found: string[] = [];
  for (let page = 1; ; page++) {
    const result = await service.list(module, {
      viewId,
      page,
      perPage: 100,
      relatedModules: [{ presence: "with", criteria: [], ...row }],
    });
    found.push(...result.records.map((record) => record.id));
    if (result.records.length < 100) break;
  }
  return ids.filter((id) => found.includes(id));
}

/** A deal needs an account. */
const dealInput = async (service: RecordService, Deal_Name: string): Promise<RecordInput> => ({
  Deal_Name,
  Stage: "Qualification",
  Closing_Date: "2026-12-31",
  Account_Name: {
    module: "Accounts",
    id: (await service.create("Accounts", { Account_Name: "Of the deal" })).id,
  },
});

describe("the related-module definition", () => {
  it("names link fields that exist and reach every module that offers the relation", () => {
    for (const [parent, rows] of Object.entries(relatedFilterRows)) {
      expect(new Set(rows.map((row) => row.label)).size).toBe(rows.length);
      for (const { relation } of rows) {
        if (!relation || relation === "Invited_Meetings") continue;
        const { module, links, outside } = relatedFilterRelations[relation];
        if (outside) {
          expect(EMAIL_FILTER_MODULES).toContain(parent);
          continue;
        }
        const fields = fixtureModules[module]?.metadata.fields ?? [];
        const targets = links.flatMap((link) => {
          const lookup = fields.find((field) => field.apiName === link)?.lookup;
          expect(lookup, `${relation}.${link}`).toBeDefined();
          return lookup?.modules ?? [lookup?.module ?? ""];
        });
        expect(targets, `${parent} by ${relation}`).toContain(parent);
      }
    }
  });
});

describe("relations between records", () => {
  const service = createFixtureRecordService({ ...context(randomUUID(), "user"), role: "admin" });
  const create = async (module: string, input: RecordInput) =>
    (await service.create(module, input)).id;
  const pair = async (module: string, input: (name: string) => RecordInput) => [
    await create(module, input("Relation linked")),
    await create(module, input("Relation bare")),
  ];
  const ref = (module: string, id: string | undefined) => ({ module, id: id ?? "" });

  const cases: [
    parent: string,
    relation: RelatedModuleFilter["module"],
    child: string,
    input: (parentId: string | undefined) => RecordInput | Promise<RecordInput>,
  ][] = [
    [
      "Accounts",
      "Contacts",
      "Contacts",
      (id) => ({ Last_Name: "C", Account_Name: ref("Accounts", id) }),
    ],
    [
      "Accounts",
      "Deals",
      "Deals",
      (id) => ({
        Deal_Name: "D",
        Stage: "Qualification",
        Closing_Date: "2026-12-31",
        Account_Name: ref("Accounts", id),
      }),
    ],
    [
      "Accounts",
      "Member_Accounts",
      "Accounts",
      (id) => ({ Account_Name: "Member", Parent_Account: ref("Accounts", id) }),
    ],
    [
      "Accounts",
      "Quotes",
      "Quotes",
      (id) =>
        quotesRecordServiceContractModule.buildMinimalValidInput({
          Account_Name: ref("Accounts", id),
        }),
    ],
    [
      "Accounts",
      "Invoices",
      "Invoices",
      (id) =>
        invoicesRecordServiceContractModule.buildMinimalValidInput({
          Account_Name: ref("Accounts", id),
        }),
    ],
    [
      "Contacts",
      "Reporting_Contacts",
      "Contacts",
      (id) => ({ Last_Name: "R", Reporting_To: ref("Contacts", id) }),
    ],
    [
      "Contacts",
      "Contact_Roles",
      "Contact_Roles",
      async (id) => ({
        Contact: ref("Contacts", id),
        Deal: ref("Deals", await create("Deals", await dealInput(service, "Role"))),
      }),
    ],
    [
      "Contacts",
      "Invited_Meetings",
      "Events",
      (id) =>
        eventsRecordServiceContractModule.buildMinimalValidInput({
          Participants: [{ type: "contact", id: id ?? "", name: "Relation linked", email: null }],
        }),
    ],
    [
      "Campaigns",
      "Child_Campaigns",
      "Campaigns",
      (id) => ({
        Type: "Conference",
        Campaign_Name: "Child",
        Parent_Campaign: ref("Campaigns", id),
      }),
    ],
    [
      "Campaigns",
      "Deals",
      "Deals",
      async (id) => ({ ...(await dealInput(service, "S")), Campaign_Source: ref("Campaigns", id) }),
    ],
  ];
  const parentInput: Record<string, (name: string) => RecordInput> = {
    Accounts: (Account_Name) => ({ Account_Name }),
    Contacts: (Last_Name) => ({ Last_Name }),
    Campaigns: (Campaign_Name) => ({ Type: "Conference", Campaign_Name }),
  };

  it.each(cases)("%s by %s", async (parent, relation, child, input) => {
    const ids = await pair(parent, parentInput[parent] ?? (() => ({})));
    const childId = await create(child, await input(ids[0]));
    expect(await filtered(service, parent, { module: relation }, ids)).toEqual([ids[0]]);
    expect(await filtered(service, parent, { module: relation, presence: "without" }, ids)).toEqual(
      [ids[1]],
    );
    await service.delete(child, [childId]);
    expect(await filtered(service, parent, { module: relation }, ids)).toEqual([]);
  });

  it("follows a converted lead to the account, contact and deal it became", async () => {
    const lead = await create("Leads", { Last_Name: "Convert", Company: "Relation" });
    const made = await service.convertLead(lead, {
      account: { create: { Account_Name: "Converted" } },
      contact: { create: { Last_Name: "Converted" } },
      deal: {
        create: { Deal_Name: "Converted", Stage: "Qualification", Closing_Date: "2026-12-31" },
      },
    });
    for (const [module, id] of [
      ["Accounts", made.accountId],
      ["Contacts", made.contactId],
      ["Deals", made.dealId],
    ] as const)
      expect(await filtered(service, module, { module: "Converted_Leads" }, [id ?? ""])).toEqual([
        id,
      ]);
  });

  it("puts a condition on the related record", async () => {
    const ids = await pair("Accounts", (Account_Name) => ({ Account_Name }));
    for (const [id, Last_Name] of [
      [ids[0], "Hit"],
      [ids[1], "Miss"],
    ] as const)
      await create("Contacts", { Last_Name, Account_Name: ref("Accounts", id) });
    const criteria = [{ field: "Last_Name", comparator: "equal" as const, value: "Hit" }];
    expect(await filtered(service, "Accounts", { module: "Contacts", criteria }, ids)).toEqual([
      ids[0],
    ]);
    expect(
      await filtered(
        service,
        "Accounts",
        { module: "Contacts", presence: "without", criteria },
        ids,
      ),
    ).toEqual([ids[1]]);
  });

  it("refuses a relation the module does not offer", async () => {
    await expect(
      filtered(service, "Accounts", { module: "Child_Campaigns" }, []),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("record access", () => {
  const orgId = randomUUID();
  const owner = createFixtureRecordService({ ...context(orgId, "owner"), role: "admin" });
  const viewer = (
    defaults: Record<string, DefaultAccess>,
    hidden: { module: string; field: string }[] = [],
  ) => {
    const data = {
      orgId,
      userId: "viewer",
      version: 1,
      profile: { id: "p", kind: "standard", permissions: standardPermissions() },
      fieldRows: hidden.map((row) => ({ ...row, access: "hidden" as const })),
      roles: [{ id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false }],
      members: [
        { userId: "viewer", roleId: "r", profileId: "p" },
        { userId: "owner", roleId: "r", profileId: "p" },
      ],
      groupMembers: [],
      defaults: Object.entries(defaults).map(([module, level]) => ({ module, level })),
      rules: [],
    } as AccessData;
    const snapshot = buildAccessSnapshot(data);
    return createFixtureRecordService(context(orgId, "viewer"), { access: async () => snapshot });
  };
  const seed = async () => {
    const account = (await owner.create("Accounts", { Account_Name: "Shared" })).id;
    const contact = (
      await owner.create("Contacts", {
        Last_Name: "Secret",
        Account_Name: { module: "Accounts", id: account },
      })
    ).id;
    return { account, contact };
  };
  const secret = [{ field: "Last_Name", comparator: "equal" as const, value: "Secret" }];

  it("a hidden related record looks the same as no related record", async () => {
    const { account } = await seed();
    const blind = viewer({ Accounts: "public_read" });
    const seeing = viewer({ Accounts: "public_read", Contacts: "public_read" });
    for (const criteria of [[], secret]) {
      const row = { module: "Contacts" as const, criteria };
      expect(await filtered(seeing, "Accounts", row, [account])).toEqual([account]);
      expect(await filtered(blind, "Accounts", row, [account])).toEqual([]);
      expect(await filtered(blind, "Accounts", { ...row, presence: "without" }, [account])).toEqual(
        [account],
      );
    }
  });

  it("a hidden field can neither be a condition nor the link", async () => {
    const { account } = await seed();
    const open = { Accounts: "public_read", Contacts: "public_read" } as const;
    await expect(
      filtered(
        viewer(open, [{ module: "Contacts", field: "Last_Name" }]),
        "Accounts",
        { module: "Contacts", criteria: secret },
        [account],
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(
      await filtered(
        viewer(open, [{ module: "Contacts", field: "Account_Name" }]),
        "Accounts",
        { module: "Contacts" },
        [account],
      ),
    ).toEqual([]);
  });

  it("a contact role counts only while its deal and contact are both readable", async () => {
    const { contact } = await seed();
    const deal = (await owner.create("Deals", await dealInput(owner, "Role"))).id;
    await owner.create("Contact_Roles", {
      Deal: { module: "Deals", id: deal },
      Contact: { module: "Contacts", id: contact },
    });
    const row = { module: "Contact_Roles" as const };
    const both = viewer({ Deals: "public_read", Contacts: "public_read" });
    expect(await filtered(both, "Deals", row, [deal])).toEqual([deal]);
    expect(await filtered(both, "Contacts", row, [contact])).toEqual([contact]);
    expect(await filtered(viewer({ Deals: "public_read" }), "Deals", row, [deal])).toEqual([]);
    expect(await filtered(viewer({ Contacts: "public_read" }), "Contacts", row, [contact])).toEqual(
      [],
    );
  });
});
