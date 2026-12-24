import {
  type AccessData,
  administratorPermissions,
  buildAccessSnapshot,
  standardPermissions,
} from "../../access";
import { startProfiles } from "../../access/team-model";
import { addTestFields, everyField } from "../../customization/test-fields";
import { type MaskingSettings, NO_MASKING, type StoredMaskRule } from "../../masking/model";
import type { OrgContext } from "../../tenancy/types";
import type { Criteria, ListQuery, RecordData, RecordInput } from "../contract";
import { shareKey } from "../record-shares";
import { installSharerAccess } from "../sharer-access";
import type { TerritoryInput } from "../territories";
import { CurrencyService } from "./currency-service";
import type { createFixtureRecordService, FixtureRecordServiceOptions } from "./index";
import { loadedStore } from "./open-store";
import { ScoringService } from "./scoring-service";
import { TerritoryService } from "./territory-service";

/** An organization that uses everything a list depends on, and questions about it; for tests. */

export type Make = typeof createFixtureRecordService;
type AnyQuery = Omit<ListQuery, "viewId" | "page" | "perPage"> & { viewId?: string };

/** Numbers that are the same in every run. */
export function numbers(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
  const below = (count: number) => Math.floor(next() * count);
  return { next, below, one: <T>(list: readonly T[]) => list[below(list.length)] as T };
}

const NAMES = ["Işık", "ISIK", "ışık", "İnci", "inci", "Şahin", "Sahin", "Kaya", "No access", "7"];
const PEOPLE = ["admin", "boss", "rep", "mate", "north", "stranger", "receiver"];
export const VIEWERS = [
  ...["admin", "boss", "rep", "mate", "north", "stranger", "receiver"],
  // The same people under other rules.
  ...["hidden", "masked", "open", "reporting", "closed", "requester", "held", "nobody"],
] as const;
export type Viewer = (typeof VIEWERS)[number];
export const MODULES = ["Leads", "Contacts", "Accounts", "Deals", "Calls", "Cases"] as const;

const maskOf = (type: StoredMaskRule["type"]): StoredMaskRule => ({
  ...{ style: "full", count: null, profiles: [], type },
});
const masking: MaskingSettings = {
  ...NO_MASKING,
  enabled: true,
  fields: {
    Leads: { Phone: maskOf("phone"), Email: maskOf("email") },
    Contacts: { Email: maskOf("email") },
  },
};

export async function listOrganization(orgId: string, make: Make, { size = 120, seed = 7 } = {}) {
  const { below, one, next } = numbers(seed);
  const ctx = (userId: string): OrgContext => ({
    ...{ orgId, orgSlug: "lists", orgName: "Lists", userId },
    role: userId === "admin" ? "admin" : "member",
  });
  const admin = make(ctx("admin"), { listMemberIds: async () => PEOPLE });
  for (const module of ["Leads", "Contacts", "Deals"])
    await addTestFields(
      ctx("admin"),
      module,
      everyField.filter(({ apiName }) =>
        ["Note", "Mail", "Count", "Serial", "Cost", "Total", "Product", "Partners"].includes(
          apiName,
        ),
      ),
    );
  const text = (index: number) => `${one(NAMES)} ${below(size / 4)}${index % 9 ? "" : " Ltd"}`;
  const email = () => `${one(["info", "INFO", "Info", "a.b"])}${below(size / 3)}@Example.test`;
  const own = (index: number) => `${one(["info", "INFO"])}${index}@Example.test`;
  const day = () => `2026-0${1 + below(9)}-1${below(9)}`;
  const ids: Record<string, string[]> = {};
  const create = async (module: string, input: (index: number) => RecordInput, count = size) => {
    ids[module] = [];
    for (let index = 0; index < count; index++) {
      const { id } = await admin.create(module, { Owner: one(PEOPLE), ...input(index) });
      ids[module]?.push(id);
    }
  };
  const link = (module: string) =>
    next() < 0.7 ? { module, id: one(ids[module] as string[]) } : null;
  const added = (index: number) => ({
    Note: index % 3 ? `n${index}` : null,
    Mail: email(),
    Count: below(5),
    Serial: String(below(6)),
    Cost: below(9),
    Partners: next() < 0.4 ? [link("Accounts"), link("Accounts")].filter(Boolean) : null,
  });
  await admin.atomically(async () => {
    await create("Accounts", (index) => ({
      Account_Name: text(index),
      Industry: one(["Education", "Communications", null]),
      Phone: `0532 ${below(20)}`,
      Annual_Revenue: below(7) * 100,
    }));
    await create("Contacts", (index) => ({
      ...{ Last_Name: text(index), Email: own(index), Phone: `0532 ${below(30)}` },
      ...{ Account_Name: link("Accounts"), Date_of_Birth: day(), ...added(index) },
    }));
    await create("Leads", (index) => ({
      ...{ Last_Name: text(index), Company: text(index), Email: next() < 0.2 ? null : own(index) },
      ...{ Phone: `0532 ${below(30)}`, Annual_Revenue: below(9), ...added(index) },
    }));
    await create("Deals", (index) => ({
      ...{ Deal_Name: text(index), Stage: "Qualification", Amount: below(9), Closing_Date: day() },
      ...{
        Account_Name: { module: "Accounts", id: one(ids.Accounts as string[]) },
        Contact_Name: link("Contacts"),
        ...added(index),
      },
    }));
    await create("Cases", (index) => ({
      ...{ Subject: text(index), Status: "New", Case_Origin: "Phone" },
      ...{ Account_Name: link("Accounts"), Email: email(), Phone: "1" },
    }));
    await create("Calls", (index) => ({
      ...{ Subject: text(index), Call_Type: "Outbound", Outgoing_Call_Status: "Scheduled" },
      ...{ Call_Start_Time: `${day()}T10:00:00+03:00`, What_Id: link("Accounts") },
    }));
    // Links to records that are gone.
    await admin.delete("Accounts", (ids.Accounts as string[]).slice(0, 4));
  });
  for (const module of ["Leads", "Contacts"])
    for (const [index, name] of ["hot", "Işık"].entries()) {
      const tag = await admin.tags.createTag(module, { name });
      // Some contacts went with their accounts.
      const { records } = loadedStore(orgId)?.modules.get(module) ?? {};
      const left = (ids[module] as string[]).filter((id) => records?.has(id));
      for (const id of left.slice(index * 9, 18)) await admin.tags.addTags(module, id, [tag.id]);
    }
  // After the records, which therefore lack the values that a read adds.
  const look = { prefixSymbol: true, decimalPlaces: 2 };
  const currencies = new CurrencyService(ctx("admin"));
  await currencies.confirmHome({ isoCode: "TRY", symbol: "TL", ...look });
  await currencies.add({
    ...{ isoCode: "USD", symbol: "$", ...look, exchangeRate: 40, isActive: true },
  });
  await new ScoringService(ctx("admin")).save({
    ...{ name: "Fit", description: "", module: "Leads", active: true, signalRules: [] },
    fieldRules: [
      {
        ...{ id: "a", points: 20 },
        criteria: {
          rows: [{ field: "Company", comparator: "contains", value: "a" }],
          pattern: "1",
        },
      },
    ],
  });
  const territories = new TerritoryService(ctx("admin"));
  await territories.start("scratch");
  const north: TerritoryInput = {
    ...{ name: "North", description: "", parentId: null, managerId: null },
    ...{ memberIds: [], permission: "read" },
    rules: {
      Accounts: {
        rows: [{ field: "Industry", comparator: "equal", value: "Education" }],
        pattern: "1",
      },
      ...{ Leads: null, Deals: null },
    },
  };
  const territory = await territories.save(north);
  await territories.settled();

  const store = loadedStore(orgId);
  if (!store) throw new Error("No such organization.");
  // Marks that only the server sets, as a commit would leave them: in a new map.
  const change = (module: string, work: (record: RecordData, index: number) => RecordInput) => {
    const current = store.modules.get(module);
    if (!current) throw new Error("No such module.");
    const records = new Map(
      [...current.records].map(([id, record], index) => [
        id,
        { ...record, fields: { ...record.fields, ...work(record, index) } } as RecordData,
      ]),
    );
    store.modules = new Map(store.modules).set(module, { ...current, records });
  };
  change("Leads", (_, index): RecordInput => (index % 5 ? {} : { Locked__s: true }));
  const at = "2026-01-01T00:00:00.000Z";
  for (const module of ["Leads", "Contacts", "Accounts"])
    for (const id of (ids[module] as string[]).slice(10, 20))
      store.recordShares = new Map(store.recordShares).set(shareKey(module, id), {
        ...{ type: "private", revision: "1" },
        entries: [{ kind: "user", id: "receiver", level: "read", related: true, by: "admin", at }],
      });

  const snapshotOf = (viewer: string) => {
    const isAdmin = viewer === "admin" || viewer === "masked";
    const userId = PEOPLE.includes(viewer) ? viewer : viewer === "reporting" ? "boss" : "rep";
    const open = ["hidden", "open", "held"].includes(viewer);
    const permissions = isAdmin ? administratorPermissions() : standardPermissions();
    if (viewer === "nobody") permissions.modules.Leads.view = false;
    const hidden = (module: string, field: string) => ({
      module,
      field,
      access: "hidden" as const,
    });
    const data: AccessData = {
      ...{ orgId, userId, version: 1, groupMembers: [], rules: [] },
      profile: { id: "p", kind: viewer === "admin" ? "administrator" : "standard", permissions },
      fieldRows:
        viewer === "hidden"
          ? [hidden("Leads", "Phone"), hidden("Leads", "Cost"), hidden("Contacts", "Account_Name")]
          : [],
      roles: [
        { id: "top", name: "Top", parentRoleId: null, shareWithPeers: false },
        { id: "sales", name: "Sales", parentRoleId: "top", shareWithPeers: false },
        { id: "desk", name: "Desk", parentRoleId: null, shareWithPeers: true },
      ],
      members: PEOPLE.map((id) => ({
        ...{ userId: id, profileId: "p", reportsTo: id === "mate" ? "boss" : null },
        roleId: { boss: "top", rep: "sales" }[id] ?? (id === "mate" ? "desk" : "sales"),
      })),
      ...(viewer === "reporting"
        ? { hierarchy: { kind: "reporting" as const, unmanaged: "administrators" as const } }
        : {}),
      defaults: MODULES.map((module) => ({ module, level: open ? "public_read" : "private" })),
      territories: [
        {
          ...{ id: territory.id, parentId: null, managerId: null },
          ...{ memberIds: ["north"], permission: "read" as const },
        },
      ],
      ...(viewer === "closed" || viewer === "requester"
        ? {
            teamModules: [
              {
                ...{ module: "Cases", profile: viewer === "closed" ? null : "requester" },
                ...{ profiles: startProfiles() },
                teamspace: { id: "t", everyone: true, subjects: [] },
              },
            ],
          }
        : {}),
      ...(viewer === "masked" ? { masking } : {}),
    };
    const snapshot = buildAccessSnapshot(data);
    return viewer === "held"
      ? { ...snapshot, held: new Map([["Contacts", new Set((ids.Contacts ?? []).slice(0, 50))]]) }
      : snapshot;
  };
  installSharerAccess(async (_ctx, userId) => snapshotOf(userId));
  const as = (viewer: string, made: Make = make, options: FixtureRecordServiceOptions = {}) => {
    const snapshot = snapshotOf(viewer);
    return made(ctx(snapshot.userId), {
      access: async () => snapshot,
      listMemberIds: async () => PEOPLE,
      listRoleIds: async () => ["top", "sales", "desk"],
      now: () => new Date("2026-12-01T09:00:00Z"),
      ...options,
    });
  };

  const nameOf = (module: string) =>
    ({ Leads: "Company", Contacts: "Last_Name", Accounts: "Account_Name", Deals: "Deal_Name" })[
      module
    ] ?? "Subject";
  /** Values that some record has, now and then in other letters, and some that none has. */
  const sampleOf = (module: string, field: string) => {
    const rows = [...(store.modules.get(module)?.records.values() ?? [])];
    const value = one(rows)?.fields[field];
    if (typeof value === "number") return value;
    if (typeof value !== "string") return "nothing";
    return one([value, value, value.toUpperCase(), value.toLowerCase(), `${value}x`]);
  };
  const leaf = (module: string): Criteria => {
    const custom = ["Leads", "Contacts", "Deals"].includes(module);
    const linked = ["Contacts", "Deals", "Cases"].includes(module);
    const equal = (field: string): Criteria => ({
      ...{ field, comparator: "equal", value: sampleOf(module, field) },
    });
    const kinds: (() => Criteria)[] = [
      () => equal(nameOf(module)),
      () => ({ field: nameOf(module), comparator: "contains", value: one(["1", "ş", "LTD"]) }),
      () => ({ field: nameOf(module), comparator: "is_not_empty", value: null }),
      () => ({ field: "Created_Time", comparator: "equal", value: { token: "TODAY" } }),
    ];
    if (["Leads", "Contacts", "Cases"].includes(module))
      kinds.push(
        () => equal("Email"),
        () => equal("Phone"),
      );
    if (["Leads", "Contacts"].includes(module))
      kinds.push(
        () => ({ field: "Tag", comparator: "equal", value: one(["hot", "Işık", "none"]) }),
        () => ({ field: "Tag", comparator: one(["is_empty", "is_not_empty"]), value: null }),
      );
    if (custom)
      kinds.push(
        ...["Note", "Mail"].map((field) => () => equal(field)),
        () => ({ field: "Count", comparator: "equal", value: below(6) }),
        () => ({ field: "Serial", comparator: "equal", value: below(6) }),
        () => ({ field: "Cost", comparator: "greater_than", value: below(9) }),
        () => ({ field: "Total", comparator: "equal", value: below(20) }),
        () => ({ field: "Exchange_Rate", comparator: "equal", value: 1 }),
        () => ({ field: "Partners", comparator: "equal", value: one(ids.Accounts as string[]) }),
        () => ({
          field: "Partners",
          comparator: "equal",
          value: sampleOf("Accounts", "Account_Name"),
        }),
      );
    if (linked)
      kinds.push(
        () => ({
          field: "Account_Name",
          comparator: "equal",
          value: one(ids.Accounts as string[]),
        }),
        () => ({
          ...{ field: "Account_Name", comparator: "equal" },
          value: { module: "Accounts", id: one(ids.Accounts as string[]) },
        }),
        () => ({
          ...{ field: "Account_Name", comparator: "equal" },
          value: one([String(sampleOf("Accounts", "Account_Name")), "No access", "restricted:0"]),
        }),
        () => ({ field: "Account_Name", comparator: "contains", value: "a" }),
        () => ({ field: "Account_Name", comparator: "is_empty", value: null }),
      );
    if (module === "Leads")
      kinds.push(() => ({ field: "Score", comparator: "equal", value: one([0, 20]) }));
    if (module === "Deals")
      kinds.push(() => ({ field: "Sales_Cycle_Duration", comparator: "equal", value: 0 }));
    if (module === "Calls")
      kinds.push(() => ({
        ...{
          field: "Outgoing_Call_Status",
          comparator: "equal",
          value: one(["Overdue", "Scheduled"]),
        },
      }));
    return one(kinds)();
  };
  const criteria = (module: string, depth = 2): Criteria =>
    depth && next() < 0.55
      ? {
          groupOperator: one(["and", "or"]),
          group: Array.from({ length: 1 + below(3) }, () => criteria(module, depth - 1)),
        }
      : leaf(module);
  const sortsOf = (module: string) => [
    ...["id", nameOf(module), "Created_Time", "Owner"],
    ...(["Contacts", "Deals", "Cases"].includes(module) ? ["Account_Name"] : []),
    ...(["Leads", "Contacts", "Deals"].includes(module) ? ["Count", "Total", "Note"] : []),
    ...(module === "Leads" ? ["Score", "Phone"] : []),
  ];
  const question = (module: string): AnyQuery => ({
    ...(next() < 0.8 ? { filters: criteria(module) } : {}),
    ...(next() < 0.7
      ? { sort: { field: one(sortsOf(module)), order: one(["asc", "desc"] as const) } }
      : {}),
    ...(next() < 0.2 ? { search: one(["isik", "sah", "1", "info"]) } : {}),
    ...(next() < 0.15 ? { systemFilters: { locked: { locked: next() < 0.5 } } } : {}),
    ...(next() < 0.1 && module === "Accounts"
      ? { relatedModules: [{ module: "Deals", presence: one(["with", "without"]), criteria: [] }] }
      : {}),
    ...(next() < 0.1 && ["Leads", "Contacts", "Accounts", "Deals"].includes(module)
      ? { activityFilter: { choice: one(["without_open_activity", "overdue"] as const) } }
      : {}),
  });
  return { as, admin, ids, store, question, criteria, territory, one, nameOf };
}
