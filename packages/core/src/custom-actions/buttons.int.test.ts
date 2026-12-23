// biome-ignore-all lint/suspicious/noTemplateCurlyInString: addresses name their fields like this
import { expect, it } from "vitest";
import { listProfiles } from "../access";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { type ButtonSource, type CustomButtonInput, createCustomButtonService } from "./buttons";

const TAB = "00000000-0000-4000-8000-000000000001";
const COMPONENT = "00000000-0000-4000-8000-000000000002";
const OWNER = { name: "city", label: "City", type: "text", required: true, sample: "" } as const;
let layouts = new Set(["standard"]);
let webTabs = { all: new Set([TAB]), own: new Set([TAB]) };
const source: ButtonSource = {
  fields: async () => new Set(["id", "City"]),
  layouts: async () => layouts,
  components: async () => new Map([[COMPONENT, [OWNER]]]),
  webTabs: async (_ctx, which) => webTabs[which],
  values: async (_ctx, _module, target) =>
    "recordIds" in target
      ? target.recordIds.map((id) => new Map([["id", id]]))
      : [new Map([["City", String(target.form.City ?? "")]])],
};
const service = createCustomButtonService(source);

async function setup() {
  const { ctx: admin } = await createTestOrganization();
  const profiles = await listProfiles(admin);
  const profile = (kind: string) => profiles.find((row) => row.kind === kind)?.id ?? "";
  const member = (await addAccessTestMember(admin, {})).ctx;
  const button = (change: Partial<CustomButtonInput> = {}): CustomButtonInput => ({
    name: "Track",
    description: "",
    action: "url",
    url: "https://example.com/?id=${Leads.id}",
    webTabId: null,
    encoding: "UTF-8",
    place: "row",
    layoutIds: [],
    relatedList: null,
    profileIds: [profile("administrator"), profile("standard")],
    ...change,
  });
  return { admin, member, profile, button };
}

it("stores a button for every place and keeps only what belongs to the place", async () => {
  const { admin, button } = await setup();
  const extra = { layoutIds: ["standard"], relatedList: "notes" };
  const url = "https://example.com";
  for (const place of ["create", "edit", "details", "list", "row", "mass", "related"] as const)
    await service.create(admin, "Leads", button({ name: place, place, url, ...extra }));
  const stored = await createCustomButtonService(source).list(admin, "Leads");
  expect(stored.map((row) => [row.place, row.layoutIds, row.relatedList])).toEqual([
    ["create", ["standard"], null],
    ["edit", ["standard"], null],
    ["details", ["standard"], null],
    ["list", [], null],
    ["row", [], null],
    ["mass", [], null],
    ["related", [], "notes"],
  ]);
  const first = stored[0];
  if (!first) throw new Error("no button");
  await service.update(admin, "Leads", first.id, 1, button({ name: "Now a row" }));
  expect((await service.list(admin, "Leads"))[0]).toMatchObject({
    name: "Now a row",
    place: "row",
    layoutIds: [],
    revision: 2,
  });
  await expect(
    service.update(admin, "Leads", first.id, 1, button({ name: "Late" })),
  ).rejects.toMatchObject({ code: "conflict" });
  expect(await service.remove(admin, "Leads", first.id)).toBe("Now a row");
  expect(await service.list(admin, "Leads")).toHaveLength(6);
});

it("refuses incomplete places, unsafe addresses and more than fifty buttons", async () => {
  const { admin, button } = await setup();
  const refused = async (change: Partial<CustomButtonInput>, field: string) =>
    expect(service.create(admin, "Leads", button(change))).rejects.toMatchObject({
      code: "validation",
      fieldErrors: { [field]: expect.any(Array) },
    });
  await refused({ name: "n".repeat(31) }, "name");
  await refused({ url: "javascript:alert(1)" }, "url");
  await refused({ place: "list" }, "url");
  await refused({ place: "details" }, "layoutIds");
  await refused({ place: "details", layoutIds: ["foreign"] }, "layoutIds");
  await refused({ place: "related" }, "relatedList");
  await refused({ place: "wizard" as "row" }, "place");
  await refused({ action: "function" as "url" }, "action");
  await refused({ action: "webTab" }, "webTabId");
  await refused({ action: "webTab", webTabId: "00000000-0000-4000-8000-000000000002" }, "webTabId");
  await refused({ profileIds: [] }, "profileIds");
  const results = await Promise.allSettled(
    Array.from({ length: 53 }, (_, n) => service.create(admin, "Leads", button({ name: `B${n}` }))),
  );
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(50);
});

it("belongs to its profiles, its layouts, its organization and to customizers", async () => {
  const { admin, member, button, profile } = await setup();
  const other = await setup();
  const own = await service.create(
    admin,
    "Leads",
    button({ place: "details", layoutIds: ["standard"] }),
  );
  const hidden = await service.create(
    admin,
    "Leads",
    button({ name: "Hidden", profileIds: [profile("administrator")] }),
  );
  expect(await service.offered(member, "Leads")).toEqual([
    {
      id: own,
      name: "Track",
      description: "",
      place: "details",
      relatedList: null,
      webTabId: null,
      componentId: null,
      opensTab: true,
    },
  ]);
  const press = { recordIds: ["7"] };
  expect(await service.open(member, "Leads", own, press)).toBe("https://example.com/?id=7");
  const missing = { code: "not_found" };
  await expect(service.open(member, "Leads", hidden, press)).rejects.toMatchObject(missing);
  await expect(service.open(other.admin, "Leads", own, press)).rejects.toMatchObject(missing);
  expect(await service.offered(other.admin, "Leads")).toEqual([]);
  layouts = new Set(["another"]);
  try {
    expect(await service.offered(member, "Leads")).toEqual([]);
    await expect(service.open(member, "Leads", own, press)).rejects.toMatchObject(missing);
  } finally {
    layouts = new Set(["standard"]);
  }
  const denied = { code: "permission_denied" };
  await expect(service.list(member, "Leads")).rejects.toMatchObject(denied);
  await expect(service.create(member, "Leads", button())).rejects.toMatchObject(denied);
  await expect(service.update(member, "Leads", own, 1, button())).rejects.toMatchObject(denied);
  await expect(service.remove(member, "Leads", own)).rejects.toMatchObject(denied);
});

it("takes as many records as its place allows", async () => {
  const { admin, button } = await setup();
  const make = (place: CustomButtonInput["place"], url = button().url) =>
    service.create(admin, "Leads", button({ name: place, place, url, layoutIds: ["standard"] }));
  const [row, mass, create, edit, list] = [
    await make("row"),
    await make("mass"),
    await make("create", "https://example.com/?c=${Leads.City}"),
    await make("edit", "https://example.com/?c=${Leads.City}"),
    await make("list", "https://example.com/all"),
  ];
  const open = (id: string, press: Parameters<typeof service.open>[3]) =>
    service.open(admin, "Leads", id, press);
  const many = (length: number) => Array.from({ length }, (_, n) => String(n + 1));
  const invalid = { code: "validation" };
  await expect(open(row, { recordIds: ["1", "2"] })).rejects.toMatchObject(invalid);
  await expect(open(row, { recordIds: [] })).rejects.toMatchObject(invalid);
  expect(await open(mass, { recordIds: ["1", "2", "2"] })).toBe("https://example.com/?id=1,2");
  expect(await open(mass, { recordIds: many(100) })).toContain(",100");
  await expect(open(mass, { recordIds: many(101) })).rejects.toMatchObject({
    ...invalid,
    messageKey: "buttonRecords",
  });
  expect(await open(create, { recordId: null, form: { City: "Ağrı" } })).toBe(
    "https://example.com/?c=A%C4%9Fr%C4%B1",
  );
  await expect(open(create, { recordId: "1", form: {} })).rejects.toMatchObject(invalid);
  await expect(open(edit, { recordId: null, form: {} })).rejects.toMatchObject(invalid);
  await expect(open(edit, { recordIds: ["1"] })).rejects.toMatchObject(invalid);
  expect(await open(list, { recordIds: [] })).toBe("https://example.com/all");
});

it("offers a web tab only to people who may open it, and keeps a button whose tab is gone", async () => {
  const { admin, member, button } = await setup();
  const id = await service.create(
    admin,
    "Leads",
    button({ action: "webTab", webTabId: TAB, url: "javascript:alert(1)", place: "list" }),
  );
  const [stored] = await service.list(admin, "Leads");
  expect(stored).toMatchObject({ action: "webTab", webTabId: TAB, url: "", place: "list" });
  expect(await service.offered(member, "Leads")).toMatchObject([{ id, webTabId: TAB }]);
  await expect(service.open(member, "Leads", id, { recordIds: [] })).rejects.toMatchObject({
    code: "not_found",
  });
  const before = webTabs;
  try {
    webTabs = { all: before.all, own: new Set() };
    expect(await service.offered(member, "Leads")).toEqual([]);
    webTabs = { all: new Set(), own: new Set() };
    expect(await service.list(admin, "Leads")).toHaveLength(1);
  } finally {
    webTabs = before;
  }
  // Back to an address: the tab is forgotten.
  await service.update(admin, "Leads", id, 1, button({ webTabId: TAB }));
  expect((await service.list(admin, "Leads"))[0]).toMatchObject({ action: "url", webTabId: null });
});

it("opens a component with the values of the record, for its profiles alone", async () => {
  const { admin, member, button, profile } = await setup();
  const open = {
    action: "component",
    url: "",
    componentId: COMPONENT,
    componentArguments: { city: { kind: "field", field: "City" } },
  } as const;
  const refused = (change: Partial<CustomButtonInput>) =>
    service.create(admin, "Leads", button({ ...open, ...change }));
  await expect(refused({ componentArguments: {} })).rejects.toThrow();
  await expect(refused({ componentId: TAB })).rejects.toThrow();
  await expect(refused({ place: "mass" })).rejects.toThrow();
  await expect(refused({ place: "list" })).rejects.toThrow();
  await expect(
    refused({ componentArguments: { city: { kind: "field", field: "Secret" } } }),
  ).rejects.toThrow();
  const id = await service.create(
    admin,
    "Leads",
    button({ ...open, place: "edit", layoutIds: ["standard"], webTabId: TAB }),
  );
  const only = await service.create(
    admin,
    "Leads",
    button({ ...open, name: "Mine", profileIds: [profile("administrator")] }),
  );
  expect(await service.offered(member, "Leads")).toEqual([
    expect.objectContaining({ id, componentId: COMPONENT, webTabId: null, opensTab: false }),
  ]);
  const press = { recordId: "7", form: { City: "Ankara" } };
  expect(await service.openComponent(member, "Leads", id, press)).toEqual({
    componentId: COMPONENT,
    texts: { city: "Ankara" },
  });
  await expect(service.open(member, "Leads", id, press)).rejects.toThrow();
  expect(await service.componentOf(member, "Leads", id)).toBe(COMPONENT);
  expect(await service.componentOf(member, "Leads", only)).toBeNull();
  expect(await service.componentOf(admin, "Contacts", id)).toBeNull();
});
