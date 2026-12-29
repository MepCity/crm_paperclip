import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { AccessData, AccessSnapshot } from "../access";
import { buildAccessSnapshot, standardPermissions } from "../access";
import { actionSchema, isRuleWritable } from "../automation/model";
import type { RecordInput } from "./contract";
import { createFixtureRecordService } from "./fixture";
import { fixtureModules } from "./fixture/registry";

/**
 * Every writable field that can name a record must answer a hidden id exactly like a missing
 * one. A new reference field fails the first test until it has a row here.
 */
let org = 0;
const ctxFor = (userId: string) => ({
  orgId: `org-coverage-${org}`,
  orgSlug: "coverage",
  orgName: "Coverage",
  userId,
  role: "member" as const,
});
function snapshotFor(userId: string): AccessSnapshot {
  const data: AccessData = {
    orgId: ctxFor(userId).orgId,
    userId,
    version: 1,
    profile: { id: "p", kind: "standard", permissions: standardPermissions() },
    fieldRows: [],
    roles: [{ id: "r", name: "R", parentRoleId: null, shareWithPeers: false }],
    members: ["alice", "bob"].map((id) => ({ userId: id, roleId: "r", profileId: "p" })),
    groupMembers: [],
    defaults: [],
    rules: [],
  };
  return buildAccessSnapshot(data);
}
const as = (userId: string) =>
  createFixtureRecordService(ctxFor(userId), { access: async () => snapshotFor(userId) });

/** Field to the module the test points it at. */
const COVERED: Record<string, string> = {
  "Leads.Partner_Company": "Partner_Companies",
  "Leads.Partner_Contact": "Partner_Contacts",
  "Accounts.Partner_Company": "Partner_Companies",
  "Accounts.Partner_Contact": "Partner_Contacts",
  "Deals.Partner_Company": "Partner_Companies",
  "Deals.Partner_Contact": "Partner_Contacts",
  "Partner_Companies.Primary_Contact": "Partner_Contacts",
  "Partner_Contacts.Partner_Company": "Partner_Companies",
  "Deal_Registrations.Partner_Company": "Partner_Companies",
  "Deal_Registrations.Partner_Contact": "Partner_Contacts",
  "Accounts.Parent_Account": "Accounts",
  "Accounts.Connected_To__s": "Leads",
  "Appointments__s.Appointment_For": "Leads",
  "Appointments__s.Contact_Name": "Contacts",
  "Appointments__s.Service_Name": "Services__s",
  "Attachments.Parent_Id": "Leads",
  "Calls.Who_Id": "Leads",
  "Calls.What_Id": "Accounts",
  "Campaigns.Parent_Campaign": "Campaigns",
  "Campaigns.Connected_To__s": "Leads",
  "Campaign_Members.Campaign": "Campaigns",
  "Campaign_Members.Lead": "Leads",
  "Campaign_Members.Contact": "Contacts",
  "Cases.Product_Name": "Products",
  "Cases.Related_To": "Contacts",
  "Cases.Account_Name": "Accounts",
  "Cases.Deal_Name": "Deals",
  "Cases.Connected_To__s": "Leads",
  "Contacts.Account_Name": "Accounts",
  "Contacts.Reporting_To": "Contacts",
  "Contacts.Vendor_Name": "Vendors",
  "Contacts.Connected_To__s": "Leads",
  "Contact_Roles.Deal": "Deals",
  "Contact_Roles.Contact": "Contacts",
  "Deals.Account_Name": "Accounts",
  "Deals.Campaign_Source": "Campaigns",
  "Deals.Contact_Name": "Contacts",
  "Deals.Connected_To__s": "Leads",
  "Events.Who_Id": "Leads",
  "Events.What_Id": "Accounts",
  "Events.Participants": "Leads",
  "Invoices.Account_Name": "Accounts",
  "Invoices.Contact_Name": "Contacts",
  "Invoices.Deal_Name__s": "Deals",
  "Invoices.Invoiced_Items": "Products",
  "Invoices.Sales_Order": "Sales_Orders",
  "Invoices.Connected_To__s": "Leads",
  "Leads.Connected_To__s": "Leads",
  "Notes.Parent_Id": "Leads",
  "Products.Connected_To__s": "Leads",
  "Products.Vendor_Name": "Vendors",
  "Projects.Account_Name": "Accounts",
  "Projects.Deal_Name": "Deals",
  "Project_Milestones.Project": "Projects",
  "Project_Time_Logs.Task": "Tasks",
  "Purchase_Orders.Contact_Name": "Contacts",
  "Purchase_Orders.Vendor_Name": "Vendors",
  "Purchase_Orders.Purchase_Items": "Products",
  "Purchase_Orders.Connected_To__s": "Leads",
  "Quotes.Deal_Name": "Deals",
  "Quotes.Contact_Name": "Contacts",
  "Quotes.Account_Name": "Accounts",
  "Quotes.Quoted_Items": "Products",
  "Quotes.Connected_To__s": "Leads",
  "Sales_Orders.Deal_Name": "Deals",
  "Sales_Orders.Quote_Name": "Quotes",
  "Sales_Orders.Contact_Name": "Contacts",
  "Sales_Orders.Account_Name": "Accounts",
  "Sales_Orders.Ordered_Items": "Products",
  "Sales_Orders.Connected_To__s": "Leads",
  "Solutions.Product_Name": "Products",
  "Solutions.Connected_To__s": "Leads",
  "Tasks.Who_Id": "Leads",
  "Tasks.What_Id": "Accounts",
  "Tasks.Milestone__s": "Project_Milestones",
  "Vendors.Connected_To__s": "Leads",
};

const NAMES: Record<string, RecordInput> = {
  Accounts: { Account_Name: "A" },
  Campaigns: { Campaign_Name: "C", Type: "Email" },
  Contacts: { Last_Name: "C" },
  Deals: { Deal_Name: "D", Stage: "Qualification", Closing_Date: "2027-01-01" },
  Leads: { Last_Name: "L", Company: "Co" },
  Products: { Product_Name: "P" },
  Vendors: { Vendor_Name: "V" },
  Quotes: { Subject: "Q" },
  Services__s: { Service_Name: "S", Members: ["bob"], Price: 1 },
  Sales_Orders: { Subject: "S" },
  Partner_Companies: {
    Partner_Company_Name: "P",
    Partner_Status: "Engaged",
    Email: "p@example.test",
  },
  Partner_Contacts: { Last_Name: "P", Email: "c@example.test" },
  Projects: { Project_Name: "P" },
  Tasks: { Subject: "T" },
  Project_Milestones: { Milestone_Name: "M" },
};

/** A deal needs an account of its own, a quote and an order also a product. */
const linked = (module: string, input: RecordInput, ids: Record<string, string>): RecordInput => {
  // Every product needs a name of its own (unique field).
  if (module === "Products") return { ...input, Product_Name: `P ${randomUUID()}` };
  if (module === "Services__s") return { ...input, Service_Name: `S ${randomUUID()}` };
  if (module === "Partner_Contacts")
    return { ...input, Partner_Company: ref("Partner_Companies", ids.Partner_Companies ?? "") };
  const project = ref("Projects", ids.Projects ?? "");
  if (module === "Tasks") return { ...input, What_Id: project };
  if (module === "Project_Milestones") return { ...input, Project: project };
  if (!["Deals", "Quotes", "Sales_Orders"].includes(module)) return input;
  const owned = { ...input, Account_Name: ref("Accounts", ids.Accounts ?? "") };
  if (module === "Deals") return owned;
  const items = module === "Quotes" ? "Quoted_Items" : "Ordered_Items";
  return { ...owned, [items]: lines(ids.Products ?? "") };
};

async function scene() {
  org++;
  const alice = as("alice");
  const bob = as("bob");
  const own: Record<string, string> = {};
  const hidden: Record<string, string> = {};
  for (const [module, input] of Object.entries(NAMES)) {
    own[module] = (
      await bob.create(module, linked(module, input, own)).catch((e) => {
        throw new Error(`${module} ${JSON.stringify(e.fieldErrors)}`);
      })
    ).id;
    hidden[module] = (await alice.create(module, linked(module, input, hidden))).id;
  }
  return { bob, own, hidden };
}

const ref = (module: string, id: string) => ({ module, id });
const lines = (id: string) => [{ Product_Name: ref("Products", id), Quantity: 1, List_Price: 1 }];

/** A record of `module` that would be accepted, without the field under test. */
function base(module: string, own: Record<string, string>): RecordInput {
  const account = ref("Accounts", own.Accounts ?? "");
  const lead = ref("Leads", own.Leads ?? "");
  const when = "2027-01-05T10:00:00Z";
  const rest: Record<string, RecordInput> = {
    Appointments__s: {
      Appointment_Name: "A",
      Appointment_For: account,
      Service_Name: ref("Services__s", own.Services__s ?? ""),
      Appointment_Start_Time: when,
    },
    Attachments: {
      ...{ File_Name: "f", Size: "0", Parent_Id: lead },
      ...{ $type: "link", $link_url: "https://example.test/f" },
    },
    Calls: {
      Subject: "S",
      Call_Type: "Outbound",
      Outgoing_Call_Status: "Scheduled",
      Call_Start_Time: when,
    },
    Campaign_Members: { Campaign: ref("Campaigns", own.Campaigns ?? "") },
    Cases: { Subject: "S", Status: "New", Case_Origin: "Phone" },
    Contact_Roles: {
      Deal: ref("Deals", own.Deals ?? ""),
      Contact: ref("Contacts", own.Contacts ?? ""),
    },
    Events: {
      Event_Title: "E",
      Meeting_Venue__s: "In-office",
      Start_DateTime: when,
      End_DateTime: "2027-01-05T11:00:00Z",
    },
    Invoices: { Subject: "I", Account_Name: account, Invoiced_Items: lines(own.Products ?? "") },
    Notes: { Note_Content: "n", Parent_Id: lead },
    Quotes: { Subject: "Q", Account_Name: account, Quoted_Items: lines(own.Products ?? "") },
    Sales_Orders: { Subject: "S", Account_Name: account, Ordered_Items: lines(own.Products ?? "") },
    Purchase_Orders: {
      Subject: "P",
      Vendor_Name: ref("Vendors", own.Vendors ?? ""),
      Purchase_Items: lines(own.Products ?? ""),
    },
    Solutions: { Solution_Title: "S", Question: "q", Answer: "a" },
    Tasks: { Subject: "T" },
    Deal_Registrations: {
      Registration_Name: "R",
      Partner_Company: ref("Partner_Companies", own.Partner_Companies ?? ""),
      Customer_Type: "New Customer",
      Customer_Company: "C",
      Email: "r@example.test",
      Closing_Date: "2027-01-31",
    },
    Project_Time_Logs: {
      Task: ref("Tasks", own.Tasks ?? ""),
      Member: "bob",
      Log_Date: "2027-01-05",
      Minutes: 30,
    },
  };
  return rest[module] ?? linked(module, NAMES[module] ?? {}, own);
}

function withField(key: string, own: Record<string, string>, id: string): RecordInput {
  const [module = "", field = ""] = key.split(".");
  const target = COVERED[key] ?? "";
  const value =
    field === "Participants"
      ? [{ type: "lead", id, name: "x", email: null }]
      : field.endsWith("_Items")
        ? lines(id)
        : ref(target, id);
  // A campaign member is exactly one lead or contact.
  const member: RecordInput =
    key === "Campaign_Members.Campaign"
      ? { Lead: ref("Leads", own.Leads ?? "") }
      : // A milestone is only accepted in the project it belongs to.
        key === "Tasks.Milestone__s"
        ? { What_Id: ref("Projects", own.Projects ?? "") }
        : {};
  return { ...base(module, own), ...member, [field]: value };
}

const UNKNOWN = "999999999999999999";
const outcome = (write: () => Promise<unknown>) =>
  write().then(
    () => "accepted",
    (error) => ({ name: error.constructor.name, ...error }),
  );

describe("reference fields", () => {
  it("are all covered here", async () => {
    const service = createFixtureRecordService(ctxFor("alice"));
    const found: string[] = [];
    for (const module of Object.keys(fixtureModules)) {
      if (fixtureModules[module as keyof typeof fixtureModules]?.readOnly) continue;
      for (const field of (await service.getModule(module)).fields) {
        const names =
          ["lookup", "multi_module_lookup", "subform"].includes(field.dataType) ||
          field.apiName === "Participants";
        const writable = !field.readOnly && (field.views.create || field.views.edit);
        // Price ranges are rows of numbers.
        if (names && writable && field.apiName !== "Pricing_Details")
          found.push(`${module}.${field.apiName}`);
      }
    }
    expect(found.sort()).toEqual(Object.keys(COVERED).sort());
  });

  it.each(Object.keys(COVERED))("%s: a hidden id answers like a missing one", async (key) => {
    const { bob, own, hidden } = await scene();
    const module = key.split(".")[0] ?? "";
    const target = COVERED[key] ?? "";
    const create = (id: string) => () => bob.create(module, withField(key, own, id));

    const field = key.split(".")[1] ?? "";
    if (field === "Connected_To__s") {
      // Stored without an existence check: both must be accepted and read back the same.
      const read = async (id: string) => {
        const created = await bob.create(module, withField(key, own, id));
        return (await bob.get(module, created.id)).fields[field];
      };
      expect(await read(hidden[target] ?? "")).toEqual(await read(UNKNOWN));
      return;
    }

    // The write reaches the field: it is accepted with a record the writer can read.
    const visible = withField(key, own, own[target] ?? "");
    const accepted: { id: string } = await (key === "Partner_Companies.Primary_Contact"
      ? // Only a contact of the company itself, which a new company does not have yet.
        bob.update(module, own[module] ?? "", { [field]: visible[field] ?? null })
      : bob.create(module, visible)
    ).catch((e) => {
      throw new Error(`visible: ${JSON.stringify(e.fieldErrors)} ${e.message}`);
    });
    const missing = await outcome(create(UNKNOWN));
    expect(missing).not.toBe("accepted");
    expect(await outcome(create(hidden[target] ?? ""))).toEqual(missing);

    const change = (id: string) => () => {
      const input = withField(key, own, id);
      return bob.update(module, accepted.id, { [field]: input[field] ?? null });
    };
    expect(await outcome(change(hidden[target] ?? ""))).toEqual(await outcome(change(UNKNOWN)));
  });
});

/**
 * Workflow rules write as the system, so what they can name is fixed by their schema: a new
 * action kind, or a reference type a field update accepts, has to be looked at here.
 */
describe("rule actions", () => {
  it("are the known ones", () => {
    expect(actionSchema.options.map((option) => option.shape.kind.value).sort()).toEqual([
      "add_tags",
      "assign_owner",
      "circuit", // writes through its functions only, with the rights of whoever published it
      "create_task", // links the task to the record that triggered the rule, nothing else
      "email",
      "field_update", // plain values only, see below
      "function", // writes through the ordinary service with the rights of a named administrator
      "notification",
      "webhook",
    ]);
  });

  it("cannot put a record id or a marker into a reference field", async () => {
    const service = createFixtureRecordService(ctxFor("alice"));
    for (const key of Object.keys(COVERED)) {
      const [module = "", name] = key.split(".");
      const field = (await service.getModule(module)).fields.find((f) => f.apiName === name);
      expect(field && isRuleWritable(field), key).toBe(false);
    }
  });
});
