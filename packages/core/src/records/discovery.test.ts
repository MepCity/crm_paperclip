import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { type AccessData, buildAccessSnapshot, standardPermissions } from "../access";
import { ConflictError, NotFoundError, RecordLockedError, ValidationError } from "../errors";
import { type FieldDefinition, type RecordData, SEARCH_RELEVANCE_SORT_FIELD } from "./contract";
import { describeDiscoveryContract } from "./discovery-contract-suite";
import { createFixtureRecordService } from "./fixture";
import {
  automaticMaster,
  duplicateGroups,
  globalSearchFields,
  globalSearchMatcher,
  isDeferredMergeRejection,
  searchableText,
  searchRelevanceScorer,
} from "./fixture/discovery";
import { loadedStore, readyStore } from "./fixture/open-store";
import { fixtureModules } from "./fixture/registry";

describeDiscoveryContract("fixture", createFixtureRecordService);

describe("discovery helpers", () => {
  it("rule 2: handles multi-selection, numeric/auto-number values and lookup display names", () => {
    expect(searchableText(["First", "Second"])).toBe("First Second");
    const field = (dataType: string): FieldDefinition => ({
      apiName: "Value",
      dataType: dataType as FieldDefinition["dataType"],
      label: "Value",
      required: false,
      readOnly: false,
      unique: false,
      massUpdate: false,
      views: { view: true, create: true, edit: true, quickCreate: false },
    });
    for (const type of [
      "text",
      "textarea",
      "phone",
      "email",
      "integer",
      "double",
      "currency",
      "bigint",
      "autonumber",
      "website",
      "multiselectpicklist",
    ])
      expect(
        globalSearchMatcher(
          globalSearchFields([field(type)]),
          "marker",
          searchableText,
        )({
          id: "test",
          fields: { Value: "Marker" },
        }),
      ).toBe(true);
    for (const type of ["boolean", "datetime", "date", "profileimage"])
      expect(
        globalSearchMatcher(
          globalSearchFields([field(type)]),
          "marker",
          searchableText,
        )({
          id: "test",
          fields: { Value: "Marker" },
        }),
      ).toBe(false);
    expect(searchableText(12345)).toBe("12345");
    expect(searchableText({ module: "Contacts", id: "opaque", name: "Display" })).toBe("Display");
    expect(searchableText({ module: "Contacts", id: "opaque" })).toBe("");
  });
  it("asks for the name of a linked record once for all that link to it", () => {
    const field = { apiName: "Of", label: "Of", dataType: "lookup" } as FieldDefinition;
    const name = vi.fn((value: unknown) =>
      (value as { id: string }).id === "1" ? "Işık Ltd" : "",
    );
    const finds = globalSearchMatcher([field, { ...field, apiName: "Also" }], "isik ltd", name);
    const row = (of: string, also: string) => ({
      id: `${of}${also}`,
      fields: { Of: { module: "Accounts", id: of }, Also: { module: "Accounts", id: also } },
    });
    const rows = Array.from({ length: 50 }, (_, index) => row(index % 5 ? "2" : "1", "3"));
    expect(rows.filter(finds)).toHaveLength(10);
    expect(finds(row("2", "1"))).toBe(true);
    expect(name).toHaveBeenCalledTimes(4);
  });
  it("rule 12: reports differing read-only business values but ignores system identity and attribution", () => {
    const bundle = fixtureModules.Contacts;
    if (!bundle) throw new Error("Missing Contacts bundle");
    const groups = duplicateGroups(
      [
        {
          id: "first",
          fields: {
            id: "first",
            Last_Name: "Marker",
            Created_Time: "2026-01-01",
            Unsubscribed_Mode: "A",
          },
        },
        {
          id: "second",
          fields: {
            id: "second",
            Last_Name: "marker",
            Created_Time: "2026-02-01",
            Unsubscribed_Mode: "B",
          },
        },
      ],
      ["Last_Name"],
      bundle.metadata.fields,
      bundle.managedFields,
    );
    expect(groups[0]?.conflictFields).toEqual(["Unsubscribed_Mode"]);
  });
  it("rule 12: treats the write lock as an access flag, never as a business conflict", () => {
    const bundle = fixtureModules.Contacts;
    if (!bundle) throw new Error("Missing Contacts bundle");
    const groups = duplicateGroups(
      [
        { id: "open", fields: { id: "open", Last_Name: "Locked Marker", Locked__s: false } },
        { id: "locked", fields: { id: "locked", Last_Name: "locked marker", Locked__s: true } },
      ],
      ["Last_Name"],
      bundle.metadata.fields,
      bundle.managedFields,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.conflictFields).toEqual([]);
  });
  it("rules 12–13: defers a group only for a lock or a unique collision", () => {
    expect(isDeferredMergeRejection(new RecordLockedError())).toBe(true);
    expect(isDeferredMergeRejection(new ConflictError("This value is already used."))).toBe(true);
    expect(isDeferredMergeRejection(new ValidationError({ Last_Name: ["Required."] }))).toBe(false);
    expect(isDeferredMergeRejection(new NotFoundError())).toBe(false);
    expect(isDeferredMergeRejection(new Error("Unexpected failure."))).toBe(false);
  });
  it("rule 13: prefers latest activity, then modification time for empty or tied activity", () => {
    const row = (id: string, activity: string | null, modified: string): RecordData => ({
      id,
      fields: { Last_Activity_Time: activity, Modified_Time: modified },
    });
    const oldActivity = row("1", "2026-01-01", "2026-03-01");
    const newActivity = row("2", "2026-02-01", "2026-01-01");
    expect(automaticMaster([oldActivity, newActivity]).id).toBe("2");
    expect(automaticMaster([row("1", null, "2026-01-01"), row("2", null, "2026-02-01")]).id).toBe(
      "2",
    );
    expect(
      automaticMaster([row("1", "2026-01-01", "2026-01-01"), row("2", "2026-01-01", "2026-02-01")])
        .id,
    ).toBe("2");
  });
});

describe("global search relevance sorting", () => {
  const newCtx = () => ({
    orgId: randomUUID(),
    orgSlug: "rel-test",
    orgName: "Relevance Test",
    userId: "owner",
    role: "admin" as const,
  });

  it("ranks exact, starts-with, word-starts-with, contains, then other-field matches with Modified_Time and id ties", async () => {
    const ctx = newCtx();
    let now = new Date("2026-01-01T10:00:00.000Z");
    const service = createFixtureRecordService(ctx, { now: () => now });

    // Create in reverse priority order with newer Modified_Time on lower-priority rows
    // so only relevance scoring (not Modified_Time) puts them in tier order.
    now = new Date("2026-01-01T10:00:00.000Z");
    const exactOld = await service.create("Accounts", { Account_Name: "RelNeedle" });
    now = new Date("2026-01-02T10:00:00.000Z");
    const exactNew = await service.create("Accounts", { Account_Name: "RelNeedle" });
    // Two exact matches at the same Modified_Time: higher id wins for stable paging.
    const exactNewHigherId = await service.create("Accounts", { Account_Name: "RelNeedle" });

    now = new Date("2026-01-03T10:00:00.000Z");
    const startsWith = await service.create("Accounts", { Account_Name: "RelNeedle Holdings" });

    now = new Date("2026-01-04T10:00:00.000Z");
    const wordStarts = await service.create("Accounts", { Account_Name: "Global RelNeedle Corp" });

    now = new Date("2026-01-05T10:00:00.000Z");
    const nameContains = await service.create("Accounts", {
      Account_Name: "PreRelNeedle",
      Description: "RelNeedle in notes",
    });

    now = new Date("2026-01-06T10:00:00.000Z");
    const otherField = await service.create("Accounts", {
      Account_Name: "Unrelated Name",
      Description: "Mentions RelNeedle here",
    });

    const expectedOrder = [
      exactNewHigherId.id,
      exactNew.id,
      exactOld.id,
      startsWith.id,
      wordStarts.id,
      nameContains.id,
      otherField.id,
    ];

    const byRelevance = await service.search({
      text: "relneedle",
      modules: ["Accounts"],
      sort: { field: SEARCH_RELEVANCE_SORT_FIELD, order: "desc" },
      perPage: 20,
    });
    expect(byRelevance[0]?.total).toBe(expectedOrder.length);
    expect(byRelevance[0]?.records.map((r) => r.id)).toEqual(expectedOrder);

    // Same matched set as Modified_Time sort (sorting never changes which records are found).
    const byModified = await service.search({
      text: "relneedle",
      modules: ["Accounts"],
      sort: { field: "Modified_Time", order: "desc" },
      perPage: 20,
    });
    expect(byModified[0]?.total).toBe(expectedOrder.length);
    expect(byModified[0]?.records.map((r) => r.id).sort()).toEqual([...expectedOrder].sort());
    expect(byModified[0]?.records[0]?.id).toBe(otherField.id);

    // Stable multi-page pagination over the full matched set (not sorting one page).
    const paged: string[] = [];
    for (const page of [1, 2, 3, 4]) {
      const res = await service.search({
        text: "relneedle",
        modules: ["Accounts"],
        sort: { field: SEARCH_RELEVANCE_SORT_FIELD, order: "desc" },
        page,
        perPage: 2,
      });
      paged.push(...(res[0]?.records.map((r) => r.id) ?? []));
    }
    expect(paged).toEqual(expectedOrder);

    // Ascending relevance order is rejected.
    await expect(
      service.search({
        text: "relneedle",
        modules: ["Accounts"],
        sort: { field: SEARCH_RELEVANCE_SORT_FIELD, order: "asc" },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("folds Turkish letters (İ/i, I/ı, ş, ğ, ü, ö, ç) identically when scoring relevance", async () => {
    const service = createFixtureRecordService(newCtx());
    const other = await service.create("Accounts", {
      Account_Name: "Diğer Firma",
      Description: "Şahin Işık",
    });
    const contains = await service.create("Accounts", {
      Account_Name: "Başşahin",
      Description: "şahin",
    });
    const wordStart = await service.create("Accounts", { Account_Name: "Kaya Şahin" });
    const startsWith = await service.create("Accounts", { Account_Name: "Şahinler" });
    const exact = await service.create("Accounts", { Account_Name: "ŞAHİN" });

    for (const query of ["sahin", "Şahin", "SAHIN", "ŞAHİN"]) {
      const res = await service.search({
        text: query,
        modules: ["Accounts"],
        sort: { field: SEARCH_RELEVANCE_SORT_FIELD, order: "desc" },
        perPage: 10,
      });
      expect(
        res[0]?.records.map((r) => r.id),
        query,
      ).toEqual([exact.id, startsWith.id, wordStart.id, contains.id, other.id]);
    }

    const scoreIstanbul = searchRelevanceScorer("Account_Name", "istanbul");
    expect(scoreIstanbul({ id: "1", fields: { Account_Name: "İSTANBUL" } })).toBe(4);
    expect(scoreIstanbul({ id: "2", fields: { Account_Name: "İstanbul Şubesi" } })).toBe(3);
    const scoreIlgaz = searchRelevanceScorer("Account_Name", "ILGAZ");
    expect(scoreIlgaz({ id: "3", fields: { Account_Name: "ılgaz" } })).toBe(4);
    expect(scoreIlgaz({ id: "4", fields: { Account_Name: "Yeni ılgaz" } })).toBe(2);
  });

  it("keeps names matching separate word prefixes above secondary fields in the first page", async () => {
    let now = new Date("2026-01-01T10:00:00Z");
    const service = createFixtureRecordService(newCtx(), { now: () => now });
    const contiguous = await service.create("Accounts", { Account_Name: "Other San Makina" });
    now = new Date("2026-01-02T10:00:00Z");
    const wordPrefixes = await service.create("Accounts", { Account_Name: "Sanayi Makina" });
    now = new Date("2026-01-03T10:00:00Z");
    for (let index = 0; index < 10; index++) {
      await service.create("Accounts", {
        Account_Name: `Supplier ${index}`,
        Account_Site: "Sanayi Makina",
      });
    }
    const { records } = await service.list("Accounts", {
      viewId: "all-accounts",
      page: 1,
      perPage: 10,
      search: "san mak",
      sort: { field: SEARCH_RELEVANCE_SORT_FIELD, order: "desc" },
    });
    expect(records.slice(0, 2).map(({ id }) => id)).toEqual([contiguous.id, wordPrefixes.id]);
  });

  it("does not leak a hidden name field through relevance order", async () => {
    const ctx = newCtx();
    let now = new Date("2026-01-01T10:00:00.000Z");
    const admin = createFixtureRecordService(ctx, { now: () => now });
    const olderExact = await admin.create("Accounts", {
      Account_Name: "SecretName",
      Description: "SecretName",
      Account_Site: "SecretName",
    });
    now = new Date("2026-01-02T10:00:00.000Z");
    const newerOther = await admin.create("Accounts", {
      Account_Name: "Plain",
      Description: "SecretName",
      Account_Site: "SecretName",
    });

    const data: AccessData = {
      orgId: ctx.orgId,
      userId: "viewer",
      version: 1,
      profile: { id: "p", kind: "standard", permissions: standardPermissions() },
      fieldRows: [{ module: "Accounts", field: "Account_Name", access: "hidden" }],
      roles: [{ id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false }],
      members: [
        { userId: "viewer", roleId: "r", profileId: "p" },
        { userId: "owner", roleId: "r", profileId: "p" },
      ],
      groupMembers: [],
      defaults: [{ module: "Accounts", level: "public_read" }],
      rules: [],
    };
    const viewer = createFixtureRecordService(
      { ...ctx, userId: "viewer", role: "member" },
      { access: async () => buildAccessSnapshot(data) },
    );
    const res = await viewer.search({
      text: "SecretName",
      modules: ["Accounts"],
      sort: { field: SEARCH_RELEVANCE_SORT_FIELD, order: "desc" },
    });
    // With Account_Name hidden, both score 0 and order falls back to Modified_Time desc.
    expect(res[0]?.records.map((r) => r.id)).toEqual([newerOther.id, olderExact.id]);
    const list = await viewer.list("Accounts", {
      viewId: "all-accounts",
      page: 1,
      perPage: 10,
      search: "SecretName",
      sort: { field: SEARCH_RELEVANCE_SORT_FIELD, order: "desc" },
    });
    expect(list.records.map(({ id }) => id)).toEqual([newerOther.id, olderExact.id]);
  });

  it("reads only the returned page when scoring thousands of matches by relevance", async () => {
    const ctx = newCtx();
    const service = createFixtureRecordService(ctx);
    const store = readyStore(ctx, () => new Date());
    const [sample] = store?.modules.get("Contacts")?.records.values() ?? [];
    const [accountId] = store?.modules.get("Accounts")?.records.keys() ?? [];
    if (!store || !sample || !accountId) throw new Error("Missing seeded sample");
    const readLinks = new Set<string>();
    const records = new Map<string, RecordData>();
    for (let i = 0; i < 4_000; i++) {
      const id = String(70_000_000_000_000 + i);
      const link = { module: "Accounts", id: accountId };
      const fullName = i === 1234 ? "PerfMatch" : i === 2345 ? "PerfMatch Senior" : `Other ${i}`;
      const fields = {
        ...sample.fields,
        id,
        Full_Name: fullName,
        Last_Name: fullName,
        Description: "PerfMatch description",
        Modified_Time: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
        get Account_Name() {
          readLinks.add(id);
          return link;
        },
      };
      records.set(id, { id, fields });
    }
    const contacts = store.modules.get("Contacts");
    if (!contacts) throw new Error("Missing Contacts store");
    store.modules = new Map(store.modules).set("Contacts", { ...contacts, records });

    const res = await service.search({
      text: "PerfMatch",
      modules: ["Contacts"],
      sort: { field: SEARCH_RELEVANCE_SORT_FIELD, order: "desc" },
      page: 1,
      perPage: 10,
    });
    expect(res[0]?.total).toBe(4_000);
    expect(res[0]?.records.slice(0, 2).map((r) => r.fields.Full_Name)).toEqual([
      "PerfMatch",
      "PerfMatch Senior",
    ]);
    // Only the 10 records on the page were resolved through resolveRead (Account_Name getter).
    expect(readLinks.size).toBe(10);
    loadedStore(ctx.orgId)?.modules.clear();
  });
});

describe("global search for Notes", () => {
  const newCtx = (userId = "owner", role: "admin" | "member" = "admin", orgId = randomUUID()) => ({
    orgId,
    orgSlug: "notes-search",
    orgName: "Notes Search",
    userId,
    role,
  });

  function accessFor(
    orgId: string,
    userId: string,
    overrides: {
      notesView?: boolean;
      leadsView?: boolean;
      defaults?: { module: string; level: "private" | "public_read" }[];
      hiddenNoteFields?: string[];
    } = {},
  ) {
    const perms = standardPermissions();
    if (overrides.notesView === false) perms.features.notes.view = false;
    if (overrides.leadsView === false)
      perms.modules.Leads = { ...perms.modules.Leads, view: false };
    const data: AccessData = {
      orgId,
      userId,
      version: 1,
      profile: { id: "p", kind: "standard", permissions: perms },
      fieldRows: (overrides.hiddenNoteFields ?? []).map((field) => ({
        module: "Notes",
        field,
        access: "hidden" as const,
      })),
      // Sibling roles with shareWithPeers: false keep viewer outside owner's role hierarchy.
      roles: [
        { id: "ceo", name: "CEO", parentRoleId: null, shareWithPeers: false },
        { id: "team-a", name: "Team A", parentRoleId: "ceo", shareWithPeers: false },
        { id: "team-b", name: "Team B", parentRoleId: "ceo", shareWithPeers: false },
      ],
      members: [
        { userId: "owner", roleId: "team-a", profileId: "p" },
        { userId, roleId: "team-b", profileId: "p" },
      ],
      groupMembers: [],
      defaults: overrides.defaults ?? [],
      rules: [],
    };
    return async () => buildAccessSnapshot(data);
  }

  it("finds notes only when Notes is explicitly requested, ignores markup and parent name, and ranks by relevance", async () => {
    const ctx = newCtx();
    let now = new Date("2026-02-01T10:00:00.000Z");
    const service = createFixtureRecordService(ctx, { now: () => now });
    const lead = await service.create("Leads", {
      Last_Name: "ParentOnlyToken",
      Company: "Acme",
    });

    now = new Date("2026-02-01T10:00:00.000Z");
    const byContent = await service.create("Notes", {
      Parent_Id: { module: "Leads", id: lead.id },
      Note_Title: "Summary",
      Note_Content: '<p style="color:#ff0000"><b>Şahin</b> &amp; Quarterly <em>review</em></p>',
    });
    now = new Date("2026-02-02T10:00:00.000Z");
    const byTitleStarts = await service.create("Notes", {
      Parent_Id: { module: "Leads", id: lead.id },
      Note_Title: "Şahin plan",
      Note_Content: "<p>Body text</p>",
    });
    now = new Date("2026-02-03T10:00:00.000Z");
    const byTitleExact = await service.create("Notes", {
      Parent_Id: { module: "Leads", id: lead.id },
      Note_Title: "ŞAHİN",
      Note_Content: "<p>Another body</p>",
    });

    // Omitting `modules` keeps Notes opt-in so default global search returns no Notes group.
    expect(
      (await service.search({ text: "sahin" })).some((group) => group.module === "Notes"),
    ).toBe(false);

    // Does not match HTML tags/attributes or parent record name.
    expect(await service.search({ text: "style", modules: ["Notes"] })).toEqual([]);
    expect(await service.search({ text: "color", modules: ["Notes"] })).toEqual([]);
    expect(await service.search({ text: "ParentOnlyToken", modules: ["Notes"] })).toEqual([]);
    expect(await service.search({ text: "no-matching-note-xyz", modules: ["Notes"] })).toEqual([]);

    // Relevance ranks Note_Title exact > starts-with > Note_Content-only match, with Turkish folding.
    const groups = await service.search({
      text: "sahin",
      modules: ["Notes"],
      sort: { field: SEARCH_RELEVANCE_SORT_FIELD, order: "desc" },
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.records.map((r) => r.id)).toEqual([
      byTitleExact.id,
      byTitleStarts.id,
      byContent.id,
    ]);
    // Parent_Id is resolved with module, id and display name for linking.
    expect(groups[0]?.records[0]?.fields.Parent_Id).toEqual({
      module: "Leads",
      id: lead.id,
      name: "ParentOnlyToken",
    });

    // nameOrTags scope searches Note_Title only, not Note_Content.
    const titleOnly = await service.search({
      text: "quarterly",
      modules: ["Notes"],
      scope: "nameOrTags",
    });
    expect(titleOnly).toEqual([]);
    const contentMatch = await service.search({
      text: "quarterly",
      modules: ["Notes"],
    });
    expect(contentMatch[0]?.records.map((r) => r.id)).toEqual([byContent.id]);
  });

  it("enforces access control on parent records, parent modules, recycled parents, notes right and hidden Note_Content", async () => {
    const orgId = randomUUID();
    const owner = createFixtureRecordService(newCtx("owner", "admin", orgId));
    const ownerLead = await owner.create("Leads", {
      Last_Name: "OwnerPrivateLead",
      Company: "Secret",
    });
    const ownerContact = await owner.create("Contacts", { Last_Name: "SharedContact" });
    const ownerPrivateNote = await owner.create("Notes", {
      Parent_Id: { module: "Leads", id: ownerLead.id },
      Note_Title: "OwnerOnlyToken SharedToken",
      Note_Content: "<p>SecretBodyToken</p>",
    });
    const contactNote = await owner.create("Notes", {
      Parent_Id: { module: "Contacts", id: ownerContact.id },
      Note_Title: "ContactNote SharedToken",
      Note_Content: "<p>Contact body</p>",
    });

    // Another organization never sees the note.
    const otherOrg = createFixtureRecordService(newCtx("owner", "admin", randomUUID()));
    expect(await otherOrg.search({ text: "OwnerOnlyToken", modules: ["Notes"] })).toEqual([]);

    // (a) Private parent module, not owner, not in role hierarchy: hidden from both records and total.
    const privateViewer = createFixtureRecordService(newCtx("viewer", "member", orgId), {
      access: accessFor(orgId, "viewer", {
        defaults: [{ module: "Leads", level: "private" }],
      }),
    });
    const viewerLead = await privateViewer.create("Leads", {
      Last_Name: "ViewerOwnLead",
      Company: "Own",
    });
    const viewerNote = await privateViewer.create("Notes", {
      Parent_Id: { module: "Leads", id: viewerLead.id },
      Note_Title: "ViewerNote SharedToken",
      Note_Content: "<p>Own body</p>",
    });
    expect(await privateViewer.search({ text: "OwnerOnlyToken", modules: ["Notes"] })).toEqual([]);
    const privateShared = await privateViewer.search({ text: "SharedToken", modules: ["Notes"] });
    expect(privateShared).toHaveLength(1);
    expect(privateShared[0]?.total).toBe(1);
    expect(privateShared[0]?.records.map((r) => r.id)).toEqual([viewerNote.id]);

    // (b) Parent module the profile cannot view (even with public_read OWD): hidden from records and total.
    const noLeadsView = createFixtureRecordService(newCtx("viewer", "member", orgId), {
      access: accessFor(orgId, "viewer", {
        leadsView: false,
        defaults: [
          { module: "Leads", level: "public_read" },
          { module: "Contacts", level: "public_read" },
        ],
      }),
    });
    expect(await noLeadsView.search({ text: "OwnerOnlyToken", modules: ["Notes"] })).toEqual([]);
    const contactOnly = await noLeadsView.search({ text: "SharedToken", modules: ["Notes"] });
    expect(contactOnly).toHaveLength(1);
    expect(contactOnly[0]?.total).toBe(1);
    expect(contactOnly[0]?.records.map((r) => r.id)).toEqual([contactNote.id]);

    // (d) User without the notes view right gets no Notes group (even when parent is readable).
    const noNotesRight = createFixtureRecordService(newCtx("viewer", "member", orgId), {
      access: accessFor(orgId, "viewer", {
        notesView: false,
        defaults: [{ module: "Leads", level: "public_read" }],
      }),
    });
    expect(await noNotesRight.search({ text: "OwnerOnlyToken", modules: ["Notes"] })).toEqual([]);
    const withLeads = await noNotesRight.search({
      text: "OwnerPrivateLead",
      modules: ["Leads", "Notes"],
    });
    expect(withLeads.map((g) => g.module)).toEqual(["Leads"]);

    // (e) Hidden Note_Content neither matches nor is returned.
    const hiddenContent = createFixtureRecordService(newCtx("viewer", "member", orgId), {
      access: accessFor(orgId, "viewer", {
        defaults: [{ module: "Leads", level: "public_read" }],
        hiddenNoteFields: ["Note_Content"],
      }),
    });
    expect(await hiddenContent.search({ text: "SecretBodyToken", modules: ["Notes"] })).toEqual([]);
    const byTitle = await hiddenContent.search({ text: "OwnerOnlyToken", modules: ["Notes"] });
    expect(byTitle).toHaveLength(1);
    expect(byTitle[0]?.total).toBe(1);
    expect(byTitle[0]?.records.map((r) => r.id)).toEqual([ownerPrivateNote.id]);
    expect("Note_Content" in (byTitle[0]?.records[0]?.fields ?? {})).toBe(false);

    // (c) Notes of a deleted (recycled) parent are not found (neither records nor total).
    const publicViewer = createFixtureRecordService(newCtx("viewer", "member", orgId), {
      access: accessFor(orgId, "viewer", {
        defaults: [{ module: "Leads", level: "public_read" }],
      }),
    });
    expect(
      (await publicViewer.search({ text: "OwnerOnlyToken", modules: ["Notes"] }))[0]?.total,
    ).toBe(1);
    await owner.delete("Leads", [ownerLead.id]);
    expect(await owner.search({ text: "OwnerOnlyToken", modules: ["Notes"] })).toEqual([]);
    expect(await publicViewer.search({ text: "OwnerOnlyToken", modules: ["Notes"] })).toEqual([]);
  });
});
