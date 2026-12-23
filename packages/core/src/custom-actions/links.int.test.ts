// biome-ignore-all lint/suspicious/noTemplateCurlyInString: addresses name their fields like this
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { cloneProfile, listProfiles, updateProfile } from "../access";
import type { OrgContext } from "../tenancy/types";
import { addAccessTestMember, createTestOrganization } from "../testing";
import { type CustomLinkInput, createCustomLinkService } from "./links";
import type { ActionSource } from "./store";

const record: Record<string, string> = { City: "Kadıköy", Website: "example.com", Email: "" };
const source: ActionSource = {
  fields: async () => new Set(["id", "City", "Website", "Email"]),
  values: async (_ctx, _module, target) =>
    ("recordIds" in target ? target.recordIds : []).map(
      (id) => new Map(Object.entries({ ...record, id })),
    ),
};
const service = createCustomLinkService(source);

async function setup() {
  const { ctx: admin } = await createTestOrganization();
  const profiles = await listProfiles(admin);
  const profile = (kind: string) => profiles.find((row) => row.kind === kind)?.id ?? "";
  const member = (await addAccessTestMember(admin, {})).ctx;
  const link = (change: Partial<CustomLinkInput> = {}): CustomLinkInput => ({
    name: "Map",
    description: "Opens a map",
    url: "https://maps.example.com/?q=${Leads.City}",
    encoding: "UTF-8",
    profileIds: [profile("administrator"), profile("standard")],
    ...change,
  });
  return { admin, member, profile, link };
}

it("stores, changes and deletes links that survive a restart", async () => {
  const { admin, link, profile } = await setup();
  const id = await service.create(admin, "Leads", link());
  const again = createCustomLinkService(source);
  const [stored] = await again.list(admin, "Leads");
  expect(stored).toMatchObject({
    ...link(),
    id,
    module: "Leads",
    revision: 1,
    updatedBy: admin.userId,
  });
  const next = link({ name: "Mail", url: "www.example.com", profileIds: [profile("standard")] });
  await service.update(admin, "Leads", id, 1, next);
  expect((await again.list(admin, "Leads"))[0]).toMatchObject({
    name: "Mail",
    url: "https://www.example.com",
    revision: 2,
  });
  await expect(service.update(admin, "Leads", id, 1, next)).rejects.toMatchObject({
    code: "conflict",
  });
  expect(await service.list(admin, "Contacts")).toEqual([]);
  expect(await service.remove(admin, "Leads", id)).toBe("Mail");
  expect(await service.list(admin, "Leads")).toEqual([]);
  await expect(service.remove(admin, "Leads", id)).rejects.toMatchObject({ code: "not_found" });
});

it("refuses unsafe addresses, unknown fields, foreign profiles, used names and an 11th link", async () => {
  const { admin, link } = await setup();
  const { profile: foreign } = await setup();
  const refused = async (change: Partial<CustomLinkInput>, field: string) =>
    expect(service.create(admin, "Leads", link(change))).rejects.toMatchObject({
      code: "validation",
      fieldErrors: { [field]: expect.any(Array) },
    });
  await refused({ url: "javascript:alert(1)" }, "url");
  await refused({ url: "https://example.com/${Leads.Salary}" }, "url");
  await refused({ url: "https://example.com/${Contacts.City}" }, "url");
  await refused({ url: `https://example.com/${"a".repeat(3000)}` }, "url");
  await refused({ profileIds: [] }, "profileIds");
  await refused({ profileIds: [foreign("standard")] }, "profileIds");
  await refused({ name: "n".repeat(51) }, "name");
  await refused({ description: "d".repeat(251) }, "description");
  await refused({ encoding: "latin" as "UTF-8" }, "encoding");
  await service.create(admin, "Leads", link());
  await refused({ name: "MAP" }, "name");
  const results = await Promise.allSettled(
    Array.from({ length: 12 }, (_, n) => service.create(admin, "Leads", link({ name: `L${n}` }))),
  );
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(9);
  expect(await service.list(admin, "Leads")).toHaveLength(10);
});

it("lets only people with the module customization permission see and change the settings", async () => {
  const { admin, member, link } = await setup();
  const id = await service.create(admin, "Leads", link());
  const denied = { code: "permission_denied" };
  await expect(service.list(member, "Leads")).rejects.toMatchObject(denied);
  await expect(service.create(member, "Leads", link())).rejects.toMatchObject(denied);
  await expect(service.update(member, "Leads", id, 1, link())).rejects.toMatchObject(denied);
  await expect(service.remove(member, "Leads", id)).rejects.toMatchObject(denied);
});

it("offers and opens a link only for its profiles, without telling its address", async () => {
  const { admin, member, link, profile } = await setup();
  const own = await service.create(admin, "Leads", link());
  const other = await service.create(
    admin,
    "Leads",
    link({ name: "Secret", profileIds: [profile("administrator")] }),
  );
  expect(await service.offered(member, "Leads")).toEqual([
    { id: own, name: "Map", description: "Opens a map", opensTab: true },
  ]);
  const recordId = randomUUID();
  expect(await service.open(member, "Leads", own, recordId)).toBe(
    "https://maps.example.com/?q=Kad%C4%B1k%C3%B6y",
  );
  const missing = { code: "not_found" };
  await expect(service.open(member, "Leads", other, recordId)).rejects.toMatchObject(missing);
  await expect(service.open(member, "Contacts", own, recordId)).rejects.toMatchObject(missing);

  // A profile without the module gets nothing of it.
  const blind = await cloneProfile(admin, {
    sourceProfileId: profile("standard"),
    name: "No leads",
  });
  const permissions = structuredClone(blind.permissions);
  permissions.modules.Leads.view = false;
  await updateProfile(admin, { profileId: blind.id, permissions });
  const reader = (await addAccessTestMember(admin, { profile: blind.id })).ctx;
  await expect(service.offered(reader, "Leads")).rejects.toMatchObject({
    code: "permission_denied",
  });
});

it("keeps organizations apart", async () => {
  const one = await setup();
  const two = await setup();
  const id = await service.create(one.admin, "Leads", one.link());
  expect(await service.list(two.admin, "Leads")).toEqual([]);
  expect(await service.offered(two.admin, "Leads")).toEqual([]);
  const foreign: OrgContext = two.admin;
  await expect(service.open(foreign, "Leads", id, "1")).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(service.remove(foreign, "Leads", id)).rejects.toMatchObject({ code: "not_found" });
});

it("explains why an address cannot be opened for a record", async () => {
  const { admin, link } = await setup();
  const id = await service.create(admin, "Leads", link({ url: "mailto:${Leads.Email}" }));
  await expect(service.open(admin, "Leads", id, "1")).rejects.toMatchObject({
    messageKey: "addressEmpty",
  });
});
