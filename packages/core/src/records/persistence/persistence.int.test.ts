import { randomUUID } from "node:crypto";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository, type RecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomizationCommand } from "../../customization/commands";
import { CustomizationService } from "../../customization/service";
import {
  addTestFields,
  fieldBase,
  type NewField,
  retireTestField,
} from "../../customization/test-fields";
import type { OrgContext } from "../../tenancy/types";
import { createTransferService } from "../../transfer/service";
import type { RecordData, RecordInput } from "../contract";
import { describeRecordHistoryContract, describeRecordServiceContract } from "../contract-suite";
import { leadsRecordServiceContractModule } from "../contract-suite-module";
import {
  createFixtureAttachmentLifecycle,
  createFixtureRecordHistoryService,
  createFixtureRecordService,
  type FixtureRecordServiceOptions,
  openRecordStore,
} from "../fixture";
import { AbmService } from "../fixture/abm-service";
import { GlobalSetService } from "../fixture/global-set-service";
import { fixtureCustomizationPort } from "../fixture/metadata-projection";
import { forgetRecordStoresForTests, readyStore } from "../fixture/open-store";
import { ScoringService } from "../fixture/scoring-service";
import { SegmentationService } from "../fixture/segmentation-service";
import { ThresholdService } from "../fixture/threshold-service";
import { describeKanbanViewContract } from "../kanban-contract-suite";
import { describeNotesContract } from "../notes-contract-suite";
import type { SubformFormat } from "../subform";
import { WriteObserverFailure } from "../write-observer";
import { createRecordPersistence, installRecordPersistence } from "./index";

let admin: pg.Client;
let db: Database;
let repository: RecordStoreRepository;
const initialize = vi.fn();

beforeAll(async () => {
  admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  // Refuses any row holding the marker, like a failing disk would refuse a commit.
  await admin.query(`create function refuse_marker() returns trigger language plpgsql as $$
    begin
      if new.data::text like '%REFUSE_ME%' then raise exception 'refused'; end if;
      return new;
    end $$;
    grant execute on function refuse_marker() to crm_app;
    create trigger refuse_marker before insert or update on record_store_entries
      for each row execute function refuse_marker();`);
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  db = createDb(url.toString());
  const real = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
  repository = {
    ...real,
    initialize: (...args) => {
      initialize(...args);
      return real.initialize(...args);
    },
  };
});
beforeEach(() => {
  initialize.mockClear();
  install();
});
afterAll(async () => {
  installRecordPersistence(undefined);
  forgetRecordStoresForTests();
  if (db) await closeDb(db);
  await admin?.end();
});

function install(demoRecords = true) {
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords,
      firstUser: async (ctx) => ctx.userId,
    }),
  );
}
const restart = () => forgetRecordStoresForTests();
const context = (): OrgContext => ({
  orgId: randomUUID(),
  orgSlug: "durable",
  orgName: "Durable Organization",
  userId: "durable-user",
  role: "admin",
});
const service = (ctx: OrgContext, options?: FixtureRecordServiceOptions) =>
  createFixtureRecordService(ctx, options);
const lead = (Last_Name: string, extra: RecordInput = {}): RecordInput => ({
  Last_Name,
  Company: "Example",
  ...extra,
});
it("persists picklist history and its definition across restarts, scoped to its organization", async () => {
  const ctx = context();
  const other = context();
  await addTestFields(ctx, "Leads", [
    {
      ...fieldBase,
      apiName: "Resolution",
      label: "Resolution",
      dataType: "picklist",
      picklist: [
        { displayValue: "Open", storedValue: "open" },
        { displayValue: "Closed", storedValue: "closed" },
      ],
      historyTracking: { enabled: true, label: "Resolution History", fields: [] },
    },
  ]);
  const records = service(ctx);
  const { id } = await records.create("Leads", lead("Example", { Resolution: "open" }));
  await records.update("Leads", id, { Resolution: "closed" });
  const query = { viewId: "all-picklist-history", page: 1, perPage: 10 };
  const name = "Resolution_History__History";
  restart();
  const reopened = service(ctx);
  expect((await reopened.list(name, query)).records.map(({ fields }) => fields.Resolution)).toEqual(
    ["closed", "open"],
  );
  await expect(service(other).getModule(name)).rejects.toMatchObject({ code: "not_found" });
  await expect(service(other).list(name, query)).rejects.toMatchObject({ code: "not_found" });
});

/** Collections as entry lists, so the comparison covers their order as well. */
function snapshot(ctx: OrgContext) {
  const store = readyStore(ctx, () => new Date());
  if (!store) throw new Error("The store is not open.");
  const list = (value: unknown): unknown =>
    value instanceof Map
      ? [...value].map(([key, item]) => [key, list(item)])
      : value instanceof Set
        ? [...value]
        : value;
  return {
    modules: [...store.modules].map(([name, state]) => [
      name,
      Object.entries(state)
        .filter(([, value]) => !(value instanceof Map && !value.size) && value !== undefined)
        .filter(([, value]) => !(Array.isArray(value) && !value.length))
        .map(([key, value]) => [key, list(value)])
        .sort(([a], [b]) => String(a).localeCompare(String(b))),
    ]),
    history: list(store.history),
    deletions: list(store.deletions),
    kanban: list(store.kanban),
    customization: list(store.customization),
    globalSets: list(store.globalSets),
    views: list(store.views),
    links: list(store.links),
    locking: list(store.locking),
    locks: list(store.locks),
    scoringRules: list(store.scoringRules),
    thresholds: list(store.thresholds),
    cpqRules: list(store.cpqRules),
    tallies: list(store.tallies),
    events: list(store.events),
    booking: list(store.booking),
    sequence: store.sequence,
  };
}
async function reopened(ctx: OrgContext) {
  restart();
  await openRecordStore(ctx);
  return snapshot(ctx);
}

describe("stored record contracts", () => {
  describeRecordServiceContract(
    "stored",
    createFixtureRecordService,
    leadsRecordServiceContractModule,
  );
  describeRecordHistoryContract(
    "stored",
    createFixtureRecordService,
    createFixtureRecordHistoryService,
    leadsRecordServiceContractModule,
  );
  describeNotesContract("stored", createFixtureRecordService);
  describeKanbanViewContract("stored", createFixtureRecordService);
});

describe("restart", () => {
  it("keeps services, appointments and their preferences", async () => {
    const ctx = context();
    await admin.query(
      "insert into organizations (id, name, slug) values ($1::uuid, 'Booked', $1::text)",
      [ctx.orgId],
    );
    const options = { now: () => new Date("2027-01-13T07:00:00.000Z") };
    const records = service(ctx, options);
    const contact = await records.create("Contacts", { Last_Name: "Client" });
    const offered = await records.create("Services__s", {
      Service_Name: "Consulting",
      Members: [ctx.userId],
      Price: 100,
    });
    const visit = await records.create("Appointments__s", {
      Appointment_Name: "Visit",
      Appointment_For: { module: "Contacts", id: contact.id },
      Service_Name: { module: "Services__s", id: offered.id },
      Appointment_Start_Time: "2027-01-21T08:00:00Z",
    });
    await records.update("Appointments__s", visit.id, {
      Appointment_Start_Time: "2027-01-21T09:00:00Z",
      Reschedule_Reason: "By Customer",
      Reschedule_Note: "Asked by phone",
    });
    const { preferences } = await records.bookingSettings();
    await records.saveBookingPreferences({ ...preferences, useJobSheet: true });
    const before = snapshot(ctx);
    expect(await reopened(ctx)).toEqual(before);
    const again = service(ctx, options);
    expect((await again.bookingSettings()).preferences.useJobSheet).toBe(true);
    expect((await again.get("Services__s", offered.id)).fields.Members).toEqual([ctx.userId]);
    expect((await again.get("Appointments__s", visit.id)).fields).toMatchObject({
      Appointment_Start_Time: "2027-01-21T09:00:00.000Z",
      Rescheduled_Count: 1,
      Reschedule_History: [expect.objectContaining({ note: "Asked by phone" })],
    });
    await expect(
      again.create("Appointments__s", {
        Appointment_Name: "Second",
        Appointment_For: { module: "Contacts", id: contact.id },
        Service_Name: { module: "Services__s", id: offered.id },
        Appointment_Start_Time: "2027-01-21T09:00:00Z",
      }),
    ).rejects.toMatchObject({ code: "validation" });
  });

  it("restores everything the engine owns, in the same order", async () => {
    const ctx = context();
    const records = service(ctx);
    const created = await records.create("Leads", lead("İlk Kayıt 🎯"), {
      idempotencyKey: "submit-1",
    });
    await records.update("Leads", created.id, {
      Company: "Changed",
      Description: "half \ud83d pair",
    });
    const note = await records.create("Notes", {
      Parent_Id: { module: "Leads", id: created.id },
      Note_Content: "Kept",
    });
    const tag = await records.tags.createTag("Leads", { name: "Hot", color: null });
    await records.tags.addTags("Leads", created.id, [tag.id]);
    const file = await records.create(
      "Attachments",
      {
        File_Name: "a.pdf",
        Size: "3",
        Parent_Id: { module: "Notes", id: note.id },
        $type: "file",
      },
      { attachedFile: true },
    );
    await createFixtureAttachmentLifecycle(ctx).publish(file.id, {
      storageKey: "key",
      checksum: "sum",
      mediaType: "application/pdf",
    });
    const converted = await records.create("Leads", lead("Converted"));
    const target = await records.convertLead(converted.id, {
      account: { create: { Account_Name: "Converted Account" } },
      contact: { create: { Last_Name: "Converted" } },
    });
    const removed = await records.create("Leads", lead("Removed"));
    await records.tags.addTags("Leads", removed.id, [tag.id]);
    await records.delete("Leads", [removed.id]);
    await records.createKanbanView("Deals", {
      name: "Mine",
      categorizeBy: "Stage",
      aggregateBy: null,
      headerStyle: "mono_color",
      fields: ["Deal_Name"],
    });
    const before = snapshot(ctx);
    expect(await reopened(ctx)).toEqual(before);

    const again = service(ctx);
    expect((await again.get("Leads", created.id)).fields).toMatchObject({
      Last_Name: "İlk Kayıt 🎯",
      Company: "Changed",
      Description: "half \ud83d pair",
      Tag: [{ id: tag.id, name: "Hot" }],
    });
    expect((await again.get("Contacts", String(target.contactId))).fields.Account_Name).toEqual(
      expect.objectContaining({ module: "Accounts", id: target.accountId }),
    );
    expect(createFixtureAttachmentLifecycle(ctx).isReady(file.id)).toBe(true);
    // Counters continue and a repeated submission still finds its record.
    const next = await again.create("Leads", lead("Next"));
    expect(BigInt(next.id)).toBeGreaterThan(BigInt(removed.id));
    const replay = await again.create("Leads", lead("Other"), { idempotencyKey: "submit-1" });
    expect(replay.id).toBe(created.id);
    const [entry] = (await again.recycleBin.list({ module: "Leads" })).entries;
    await again.recycleBin.restore([String(entry?.id)]);
    expect((await again.get("Leads", removed.id)).fields.Tag).toEqual([
      { id: tag.id, name: "Hot" },
    ]);
    const restored = snapshot(ctx);
    expect(await reopened(ctx)).toEqual(restored);
  });

  it("creates the synthetic records once and keeps deleted ones deleted", async () => {
    const ctx = context();
    await openRecordStore(ctx);
    const store = readyStore(ctx, () => new Date());
    const ids = [...(store?.modules.get("Leads")?.records.keys() ?? [])];
    expect(ids).toHaveLength(250);
    const target = ids.at(-1) as string;
    await service(ctx).delete("Leads", [target]);
    restart();
    await expect(service(ctx).get("Leads", target)).rejects.toThrow("not found");
    expect(initialize).toHaveBeenCalledTimes(1);
  });

  it("does not take jsonb's key order for a change", async () => {
    const ctx = context();
    const account = await service(ctx).create("Accounts", { Account_Name: "Parent" });
    const reference = { module: "Accounts", id: account.id };
    const contact = await service(ctx).create("Contacts", {
      Last_Name: "Child",
      Account_Name: reference,
    });
    restart();
    await service(ctx).update("Contacts", contact.id, { Account_Name: reference });
    const page = await createFixtureRecordHistoryService(ctx).list("Contacts", contact.id, {
      perPage: 25,
    });
    expect(
      JSON.stringify(page.events.filter((event) => event.kind !== "record_created")),
    ).not.toContain("Account_Name");
  });

  it("reads a stored empty checkbox as unticked and stores it with the next save only", async () => {
    install(false);
    const ctx = context();
    const { id } = await service(ctx).create("Leads", lead("Old"));
    const box = async () =>
      (
        await admin.query(
          `select data->'fields'->'Email_Opt_Out' as value, xmin::text from record_store_entries
            where organization_id = $1 and module = 'Leads' and entry_key = $2 and kind = 'record'`,
          [ctx.orgId, id],
        )
      ).rows[0];
    expect((await box()).value).toBe(false);
    await admin.query(
      `update record_store_entries set data = jsonb_set(data, '{fields,Email_Opt_Out}', 'null')
        where organization_id = $1 and module = 'Leads' and entry_key = $2 and kind = 'record'`,
      [ctx.orgId, id],
    );
    const before = await box();
    restart();
    const filters = { field: "Email_Opt_Out", comparator: "equal", value: false } as const;
    expect(await service(ctx).count("Leads", { viewId: "all-leads", filters })).toBe(1);
    await service(ctx).create("Leads", lead("Another"));
    expect(await box()).toEqual(before);
    await service(ctx).update("Leads", id, { City: "A" });
    expect((await box()).value).toBe(false);
    const { events } = await createFixtureRecordHistoryService(ctx).list("Leads", id, {
      perPage: 25,
    });
    expect(events).toHaveLength(2);
    expect(JSON.stringify(events)).not.toContain("Email_Opt_Out");
  });

  it("starts empty without the synthetic records", async () => {
    install(false);
    const ctx = context();
    await openRecordStore(ctx);
    const store = readyStore(ctx, () => new Date());
    for (const [, module] of store?.modules ?? []) expect(module.records.size).toBe(0);
    const created = await service(ctx).create("Leads", lead("First"));
    restart();
    expect((await service(ctx).get("Leads", created.id)).fields.Last_Name).toBe("First");
  });

  it("loads an organization once for concurrent first requests", async () => {
    const ctx = context();
    const load = vi.spyOn(repository, "load");
    try {
      const names = Array.from({ length: 12 }, (_, index) => `Parallel ${index}`);
      const created = await Promise.all(
        names.map((name) => service(ctx).create("Leads", lead(name))),
      );
      expect(new Set(created.map((record) => record.id)).size).toBe(12);
      expect(load).toHaveBeenCalledTimes(1);
      expect(initialize).toHaveBeenCalledTimes(1);
    } finally {
      load.mockRestore();
    }
  });
});

describe("commit", () => {
  it("keeps every one of many concurrent edits to one record", async () => {
    const ctx = context();
    const { id } = await service(ctx).create("Leads", lead("Shared"));
    const edits = { City: "İzmir", State: "Ege", Phone: "1", Mobile: "2", Website: "x.test" };
    await Promise.all(
      Object.entries(edits).map(([name, value]) =>
        service(ctx).update("Leads", id, { [name]: value }),
      ),
    );
    restart();
    expect((await service(ctx).get("Leads", id)).fields).toMatchObject(edits);
  });

  it("commits exactly one of two concurrent edits with the same seen value", async () => {
    const ctx = context();
    const { id } = await service(ctx).create("Leads", lead("Shared"));
    const seen = { Company: "Example" };
    const outcomes = await Promise.allSettled(
      ["First edit", "Second edit"].map((Company) =>
        service(ctx).update("Leads", id, { Company }, { seen }),
      ),
    );
    const committed = outcomes.filter((outcome) => outcome.status === "fulfilled");
    const refused = outcomes.filter((outcome) => outcome.status === "rejected");
    expect(committed).toHaveLength(1);
    expect(refused).toMatchObject([{ reason: { code: "record_changed" } }]);
    restart();
    expect((await service(ctx).get("Leads", id)).fields.Company).toBe(
      committed[0]?.value.fields.Company,
    );
  });

  it("changes nothing in memory when the database refuses", async () => {
    const ctx = context();
    const records = service(ctx);
    const kept = await records.create("Leads", lead("Kept"));
    const before = snapshot(ctx);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(records.create("Leads", lead("REFUSE_ME"))).rejects.toThrow("refused");
      await expect(records.update("Leads", kept.id, { City: "REFUSE_ME" })).rejects.toThrow();
      await expect(
        records.tags.createTag("Leads", { name: "REFUSE_ME", color: null }),
      ).rejects.toThrow();
      await expect(
        records.convertLead(kept.id, {
          account: { create: { Account_Name: "Good" } },
          contact: { create: { Last_Name: "REFUSE_ME" } },
        }),
      ).rejects.toThrow();
      await expect(
        records.massUpdate(
          "Leads",
          [kept.id, ...(before.modules.length ? await someLeads(ctx, 5) : [])],
          { City: "REFUSE_ME" },
        ),
      ).rejects.toThrow();
    } finally {
      log.mockRestore();
    }
    expect(snapshot(ctx)).toEqual(before);
    expect(await reopened(ctx)).toEqual(before);
    await expect(records.update("Leads", kept.id, { City: "Works" })).resolves.toBeDefined();
  });

  it("stores a conversion with everything it moves, or nothing of it", async () => {
    const ctx = context();
    const records = service(ctx);
    const open = await records.create("Leads", lead("Moving"));
    const who = { module: "Leads", id: open.id };
    const note = await records.create("Notes", { Note_Content: "kept", Parent_Id: who });
    const task = await records.create("Tasks", { Subject: "Open", Who_Id: who });
    const tag = await records.tags.createTag("Leads", { name: "Warm", color: null });
    await records.tags.addTags("Leads", open.id, [tag.id]);
    const before = snapshot(ctx);
    // The deal is written last, after the account, the contact and the moved note.
    const convert = (Deal_Name: string) =>
      service(ctx).convertLead(open.id, {
        account: { create: {} },
        contact: { create: {} },
        deal: { create: { Deal_Name, Stage: "Qualification", Closing_Date: "2027-01-01" } },
      });
    await expect(convert("REFUSE_ME")).rejects.toThrow("refused");
    expect(snapshot(ctx)).toEqual(before);
    expect(await reopened(ctx)).toEqual(before);

    const outcomes = await Promise.allSettled([convert("One"), convert("Two")]);
    const done = outcomes.flatMap((outcome) =>
      outcome.status === "fulfilled" ? [outcome.value] : [],
    );
    expect(done).toHaveLength(1);
    const converted = snapshot(ctx);
    expect(await reopened(ctx)).toEqual(converted);
    const after = service(ctx);
    const contact = { module: "Contacts", id: done[0]?.contactId };
    expect((await after.get("Notes", note.id)).fields.Parent_Id).toMatchObject(contact);
    expect((await after.get("Tasks", task.id)).fields).toMatchObject({
      Who_Id: contact,
      What_Id: { module: "Deals", id: done[0]?.dealId },
    });
    expect((await after.get("Leads", open.id)).fields.Converted__s).toBe(true);
  });

  it("deletes an account with its related records in one commit, or nothing of it", async () => {
    const ctx = context();
    const records = service(ctx);
    const account = await records.create("Accounts", { Account_Name: "Tree" });
    const Account_Name = { module: "Accounts", id: account.id };
    const contact = await records.create("Contacts", { Last_Name: "Child", Account_Name });
    const deal = await records.create("Deals", {
      Deal_Name: "Child",
      Account_Name,
      Stage: "Qualification",
      Closing_Date: "2027-01-31",
    });
    const note = await records.create("Notes", {
      Parent_Id: { module: "Contacts", id: contact.id },
      Note_Content: "Deep",
    });
    const before = await reopened(ctx);
    // The last related record cannot be stored: the ones before it must not be gone.
    await admin.query(`create function refuse_deleted_note() returns trigger language plpgsql as $$
      begin
        if new.kind = 'deleted_record' and new.module = 'Notes' then raise exception 'refused'; end if;
        return new;
      end $$;
      grant execute on function refuse_deleted_note() to crm_app;
      create trigger refuse_deleted_note before insert on record_store_entries
        for each row execute function refuse_deleted_note();`);
    try {
      await expect(service(ctx).delete("Accounts", [account.id])).rejects.toThrow();
    } finally {
      await admin.query(
        "drop trigger refuse_deleted_note on record_store_entries; drop function refuse_deleted_note();",
      );
    }
    expect(snapshot(ctx)).toEqual(before);
    expect(await reopened(ctx)).toEqual(before);

    await service(ctx).delete("Accounts", [account.id]);
    await reopened(ctx);
    const rows = [
      ["Accounts", account.id],
      ["Contacts", contact.id],
      ["Deals", deal.id],
      ["Notes", note.id],
    ] as const;
    for (const [module, id] of rows)
      await expect(service(ctx).get(module, id)).rejects.toThrow("Record not found.");
    const [entry] = (await service(ctx).recycleBin.list()).entries;
    expect(entry).toMatchObject({ recordId: account.id, relatedCount: 3 });
    await service(ctx).recycleBin.restore([entry?.id ?? ""]);
    await reopened(ctx);
    for (const [module, id] of rows) expect((await service(ctx).get(module, id)).id).toBe(id);
  });

  it("keeps the record locking of an organization across a restart, or nothing of it", async () => {
    const ctx = context();
    const other = context();
    const inBerlin = (name: string) => ({
      name,
      criteria: { field: "City", comparator: "equal" as const, value: "Berlin" },
    });
    const configuration = {
      manual: true,
      automatic: true,
      rules: [inBerlin("Berlin")],
      exemptProfiles: [],
      restrictedActions: ["edit" as const],
      editableFields: ["Phone"],
    };
    const { locking } = service(ctx);
    const stored = await service(ctx).create("Leads", lead("Stored", { City: "Berlin" }));
    await expect(
      locking.configure("Leads", {
        ...configuration,
        rules: [inBerlin("REFUSE_ME")],
        applyToExisting: true,
      }),
    ).rejects.toThrow();
    expect((await locking.setup("Leads")).configuration).toBeNull();
    expect((await service(ctx).get("Leads", stored.id)).fields.Locked__s).toBe(false);
    await locking.configure("Leads", { ...configuration, applyToExisting: true });
    const byHand = await service(ctx).create("Leads", lead("By hand"));
    await locking.lock("Leads", byHand.id, "Signed");
    const elsewhere = await service(other).create("Leads", lead("Other", { City: "Berlin" }));
    expect(elsewhere.fields.Locked__s).toBe(false);
    const before = snapshot(ctx);
    expect(await reopened(ctx)).toEqual(before);
    expect((await service(ctx).locking.info("Leads", stored.id)).lock?.rule?.name).toBe("Berlin");
    expect((await service(ctx).locking.info("Leads", byHand.id)).lock?.reason).toBe("Signed");
    for (const { id } of [stored, byHand])
      await expect(service(ctx).update("Leads", id, { Company: "X" })).rejects.toMatchObject({
        code: "record_locked",
      });
    expect((await service(other).locking.setup("Leads")).configuration).toBeNull();
    await service(ctx).locking.remove("Leads");
    await reopened(ctx);
    await service(ctx).update("Leads", stored.id, { Company: "X" });
  });

  it("shows a write to other requests only once it is stored", async () => {
    const ctx = context();
    const { id } = await service(ctx).create("Leads", lead("Before"));
    const seen: unknown[] = [];
    const commit = repository.commit;
    const spy = vi.spyOn(repository, "commit").mockImplementation(async (...args) => {
      seen.push((await service(ctx).get("Leads", id)).fields.Last_Name);
      return commit(...args);
    });
    try {
      await service(ctx).update("Leads", id, { Last_Name: "After" });
    } finally {
      spy.mockRestore();
    }
    expect(seen).toEqual(["Before"]);
    expect((await service(ctx).get("Leads", id)).fields.Last_Name).toBe("After");
  });

  it("reloads instead of overwriting a commit of another process", async () => {
    const ctx = context();
    const { id } = await service(ctx).create("Leads", lead("Mine"));
    const stored = await repository.load(ctx.orgId);
    await repository.commit(ctx.orgId, stored?.revision ?? 0, {
      upserts: [
        {
          kind: "record",
          module: "Leads",
          key: "777",
          json: JSON.stringify({ id: "777", fields: { Last_Name: "Theirs" } }),
        },
      ],
      deletes: [],
    });
    // The write runs again on top of the other process's data.
    await service(ctx).update("Leads", id, { City: "A" });
    restart();
    expect((await service(ctx).get("Leads", id)).fields.City).toBe("A");
    expect((await service(ctx).get("Leads", "777")).fields.Last_Name).toBe("Theirs");
  });

  it("learns the outcome when the answer to a commit is lost", async () => {
    const ctx = context();
    const { id } = await service(ctx).create("Leads", lead("Old"));
    const { RecordStoreUnknownOutcomeError } = await import("@crm/db/record-store");
    const commit = repository.commit;
    const spy = vi.spyOn(repository, "commit").mockImplementationOnce(async (...args) => {
      await commit(...args);
      throw new RecordStoreUnknownOutcomeError("lost");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(service(ctx).update("Leads", id, { City: "Stored" })).rejects.toThrow("lost");
    } finally {
      spy.mockRestore();
      log.mockRestore();
    }
    expect((await service(ctx).get("Leads", id)).fields.City).toBe("Stored");
    await service(ctx).update("Leads", id, { State: "Next" });
  });

  it("removes a refused write from the database as well", async () => {
    const ctx = context();
    const events: string[] = [];
    const records = service(ctx, {
      writeObserver: {
        assertEditable: async () => {},
        submit: async ([event]) => {
          if (event?.label === "Refused") throw new WriteObserverFailure("no request");
        },
        afterWrite: async ({ record }) => {
          // The observer runs on a stored record and may write through the service itself.
          events.push(String((await service(ctx).get("Leads", record.id)).fields.Last_Name));
          await service(ctx).update("Leads", record.id, { City: "Observed" });
        },
      },
    });
    const accepted = await records.create("Leads", lead("Accepted"));
    await expect(records.create("Leads", lead("Refused"))).rejects.toThrow("no request");
    expect(events).toEqual(["Accepted"]);
    restart();
    expect((await service(ctx).get("Leads", accepted.id)).fields.City).toBe("Observed");
    const refused = await service(ctx).search({ text: "Refused", modules: ["Leads"] });
    expect(refused.flatMap((group) => group.records)).toEqual([]);
  });

  it("separates organizations", async () => {
    const [a, b] = [context(), context()];
    const { id } = await service(a).create("Leads", lead("Only A"));
    await openRecordStore(b);
    restart();
    await expect(service(b).get("Leads", id)).rejects.toThrow("not found");
  });
});

describe("a read of every record", () => {
  it("lets others work meanwhile and answers from the state it began on", async () => {
    const ctx = context();
    const { id } = await service(ctx).create("Accounts", { Account_Name: "Old name" });
    await service(ctx).atomically(async () => {
      for (let index = 0; index < 1_000; index++)
        await service(ctx).create("Contacts", {
          Last_Name: `Person ${index}`,
          Account_Name: { module: "Accounts", id },
        });
    });
    const named = (name: string) => ({
      viewId: "all-contacts",
      filters: { field: "Account_Name", comparator: "contains", value: name } as const,
    });
    const page = { page: 1, perPage: 10, sort: { field: "Account_Name", order: "asc" } } as const;
    const plain = await service(ctx).list("Contacts", { ...named("Old"), ...page });
    expect(plain.records).toHaveLength(10);
    // Every look at the clock ends a turn.
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => {
      now += 1_000;
      return now;
    });
    try {
      // More of them than run at once: the last ones start after the change.
      let left = 6;
      const reads = Array.from({ length: left }, () =>
        service(ctx)
          .list("Contacts", { ...named("Old"), ...page })
          .finally(() => left--),
      );
      const counted = service(ctx).count("Contacts", named("Old"));
      await new Promise((resolve) => setImmediate(resolve));
      await service(ctx).update("Accounts", id, { Account_Name: "New name" });
      expect(left).toBe(6);
      for (const read of await Promise.all(reads)) expect(read).toEqual(plain);
      expect(await counted).toBe(1_000);
      expect(await service(ctx).count("Contacts", named("Old"))).toBe(0);
      expect(await service(ctx).count("Contacts", named("New"))).toBe(1_000);
    } finally {
      clock.mockRestore();
    }
  });
});

describe("several writes as one", () => {
  const member = { id: "durable-user", name: "Member" };
  const csv = (rows: string[]) =>
    new TextEncoder().encode(["Last Name,Company", ...rows].join("\n"));
  const mapping = [
    { column: 0, field: "Last_Name" },
    { column: 1, field: "Company" },
  ];
  /** Longer than any import, so that it is stored in one part. */
  const ONE_PART = { partMs: 1e12, sharedPartMs: 1e12 };
  const transfer = (limits = {}) =>
    createTransferService({
      limits,
      records: (ctx) => service(ctx),
      authorize: async () => {},
      listActors: async () => [member],
    });
  const runImport = async (ctx: OrgContext, rows: string[], limits = {}) => {
    const transfers = transfer(limits);
    const { uploadId } = await transfers.previewImport(ctx, "Leads", {
      name: "leads.csv",
      charset: "UTF-8",
      bytes: csv(rows),
    });
    return transfers.runImport(ctx, "Leads", uploadId, {
      mode: "add",
      mapping,
      defaults: [],
      ignoreEmptyOnUpdate: false,
    } as never);
  };

  it("stores a short import in one commit and keeps no row when storing fails", async () => {
    const ctx = context();
    await openRecordStore(ctx);
    const commit = vi.spyOn(repository, "commit");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const before = snapshot(ctx);
      await expect(runImport(ctx, ["One,A", "REFUSE_ME,B", "Three,C"])).rejects.toThrow("refused");
      expect(snapshot(ctx)).toEqual(before);
      commit.mockClear();
      const job = await runImport(ctx, ["One,A", "Two,B", "Three,C"]);
      expect(job.counts.created).toBe(3);
      expect(commit).toHaveBeenCalledTimes(1);
    } finally {
      commit.mockRestore();
      log.mockRestore();
    }
    const imported = snapshot(ctx);
    expect(await reopened(ctx)).toEqual(imported);
  });

  it("stores imported auto numbers and rolls back their counter with a failed import", async () => {
    const ctx = context();
    await addTestFields(ctx, "Leads", [
      {
        ...fieldBase,
        apiName: "Contract_No",
        label: "Contract Number",
        dataType: "autonumber",
        readOnly: true,
        autoNumber: { prefix: "C-", start: 1, suffix: "/X" },
      },
    ]);
    const transfers = transfer(ONE_PART);
    const run = async (rows: string) => {
      const { uploadId } = await transfers.previewImport(ctx, "Leads", {
        name: "numbered.csv",
        charset: "UTF-8",
        bytes: new TextEncoder().encode(`Last Name,Company,Contract Number\n${rows}\n`),
      });
      return transfers.runImport(ctx, "Leads", uploadId, {
        mode: "add",
        mapping: [...mapping, { column: 2, field: "Contract_No" }],
        defaults: [],
        ignoreEmptyOnUpdate: false,
      });
    };
    const imported = await run("Imported,Example,C-50/X");
    expect(imported.counts.created).toBe(1);
    restart();
    const saved = await service(ctx).list("Leads", {
      viewId: "all-leads",
      page: 1,
      perPage: 10,
      filters: { field: "Last_Name", comparator: "equal", value: "Imported" },
    });
    expect(saved.records[0]?.fields.Contract_No).toBe("C-50/X");
    expect((await service(ctx).create("Leads", lead("Next"))).fields.Contract_No).toBe("C-51/X");
    const before = snapshot(ctx);
    await expect(run("Discarded,Example,C-900/X\nREFUSE_ME,Example,")).rejects.toThrow("refused");
    expect(await reopened(ctx)).toEqual(before);
    const next = await service(ctx).create("Leads", lead("After failure"));
    expect(next.fields.Contract_No).toBe("C-52/X");
  });

  it("does not lose a save made while an import runs", async () => {
    const ctx = context();
    const { id } = await service(ctx).create("Leads", lead("Neighbour"));
    const [, saved] = await Promise.all([
      runImport(
        ctx,
        Array.from({ length: 20 }, (_, index) => `Row ${index},X`),
      ),
      service(ctx).update("Leads", id, { City: "Saved" }),
    ]);
    expect(saved.fields.City).toBe("Saved");
    restart();
    expect((await service(ctx).get("Leads", id)).fields.City).toBe("Saved");
    const found = await service(ctx).search({ text: "Row ", modules: ["Leads"] });
    expect(found[0]?.total).toBe(20);
  });

  it("shows a part of an import to nobody before it is stored, and answers readers meanwhile", async () => {
    const ctx = context();
    await service(ctx).create("Leads", lead("Neighbour"));
    // Every look at the clock ends a turn, so the import yields after each row.
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => {
      now += 1_000;
      return now;
    });
    try {
      let done = false;
      const job = runImport(
        ctx,
        Array.from({ length: 100 }, (_, index) => `Row ${index},X`),
        ONE_PART,
      ).finally(() => {
        done = true;
      });
      const totals: number[] = [];
      while (!done) {
        const found = await service(ctx).search({ text: "Row ", modules: ["Leads"] });
        if (!done) totals.push(found[0]?.total ?? 0);
        await new Promise((resolve) => setImmediate(resolve));
      }
      expect((await job).counts.created).toBe(100);
      // How many answers fit in depends on how busy the computer is; that they came is what counts.
      expect(totals.length).toBeGreaterThan(5);
      // Nothing at first, then all of it at once: the commit is out before the job is answered.
      expect(totals.filter((total) => total !== 0 && total !== 100)).toEqual([]);
      expect(totals[0]).toBe(0);
    } finally {
      clock.mockRestore();
    }
    const stored = snapshot(ctx);
    expect(await reopened(ctx)).toEqual(stored);
  });

  it("stores an import that needs several statements completely and in order", async () => {
    const ctx = context();
    const job = await runImport(
      ctx,
      Array.from({ length: 2_200 }, (_, index) => `Row ${index},${"Long company ".repeat(8)}`),
    );
    expect(job.counts.created).toBe(2_200);
    const stored = snapshot(ctx);
    expect(await reopened(ctx)).toEqual(stored);
  });

  it("undoes the whole unit when an observer refuses one of its writes", async () => {
    const ctx = context();
    await openRecordStore(ctx);
    const before = snapshot(ctx);
    const seen: RecordData[] = [];
    const records = service(ctx, {
      writeObserver: {
        assertEditable: async () => {},
        submit: async (events) => {
          seen.push(...events.map((event) => event.record));
          throw new WriteObserverFailure("refused");
        },
        afterWrite: async () => {},
      },
    });
    await expect(
      records.atomically(async () => {
        await records.create("Leads", lead("First"));
        expect(seen).toHaveLength(0);
        await records.create("Leads", lead("Second"));
      }),
    ).rejects.toThrow("refused");
    expect(seen).toHaveLength(2);
    // Everything is as before except the counters: a refused id is never given out again.
    const counters = /^(nextId|nextAutoNumber)$/;
    const data = (state: ReturnType<typeof snapshot>) => ({
      ...state,
      sequence: 0,
      modules: state.modules.map(([name, entries]) => [
        name,
        (entries as [string, unknown][]).filter(([key]) => !counters.test(key)),
      ]),
    });
    const after = snapshot(ctx);
    expect(data(after)).toEqual(data(before));
    expect(await reopened(ctx)).toEqual(after);
    const next = await service(ctx).create("Leads", lead("Next"));
    expect(BigInt(next.id)).toBe(BigInt(String(seen[1]?.id)) + 1n);
  });

  it("keeps added fields, their values, layouts and saved views across a restart", async () => {
    const ctx = context();
    const customize = async (command: CustomizationCommand) =>
      new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
        "Leads",
        { expectedRevision: (await service(ctx).getModuleProjection("Leads")).revision, command },
        [command.type],
      );
    const field = {
      label: "Contract no",
      required: false,
      readOnly: true,
      unique: false,
      massUpdate: false,
      views: { view: true, create: false, edit: false, quickCreate: false },
      apiName: "Contract_No",
      dataType: "autonumber" as const,
      autoNumber: { prefix: "C", start: 5, suffix: "" },
    };
    await customize({ type: "field.create", field });
    await customize({ type: "module.patch", properties: { pluralLabel: "Prospects" } });
    const { id, fields } = await service(ctx).create("Leads", lead("Numbered"));
    expect(fields.Contract_No).toBe("C5");
    const view = await service(ctx).createView("Leads", {
      name: "Contracts",
      columns: ["Contract_No"],
      criteria: { field: "Contract_No", comparator: "starts_with", value: "C" },
      sort: { field: "Contract_No", order: "asc" },
      sharing: { access: "only_me", userIds: [], roleIds: [] },
    });
    const before = snapshot(ctx);
    expect(await reopened(ctx)).toEqual(before);
    restart();
    const metadata = await service(ctx).getModuleProjection("Leads");
    expect(metadata.pluralLabel).toBe("Prospects");
    expect(metadata.fields).toContainEqual(expect.objectContaining({ ...field, custom: true }));
    expect(await service(ctx).getView("Leads", view.id)).toEqual(view);
    const query = { viewId: view.id, page: 1, perPage: 10 } as const;
    expect((await service(ctx).list("Leads", query)).records.map((row) => row.id)).toEqual([id]);
    expect((await service(ctx).create("Leads", lead("Next"))).fields.Contract_No).toBe("C6");
    const fieldId = metadata.fields.find((item) => item.apiName === "Contract_No")?.id ?? "";
    const autoNumber = { prefix: "D-", start: 1, suffix: "" };
    await customize({ type: "field.patch", fieldId, properties: { autoNumber }, renumber: true });
    const renumbered = snapshot(ctx);
    expect(await reopened(ctx)).toEqual(renumbered);
    const last = (await service(ctx).create("Leads", lead("Last"))).fields.Contract_No;
    const rows =
      readyStore(ctx, () => new Date())
        ?.modules.get("Leads")
        ?.records.values() ?? [];
    const numbers = [...rows].map((row) => row.fields.Contract_No);
    expect(last).toBe(`D-${numbers.length}`);
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it("keeps a module usable whose own field has the name of a later built-in one", async () => {
    const ctx = context();
    // How an organization was stored before partners came: the field under its usual name.
    const rename = async (one: OrgContext) => {
      await admin.query(
        `update record_store_entries set data = replace(regexp_replace(data::text,
            '"(field:Partner_(Company|Contact)"|Partner_(Company|Contact)": null)(, )?', '', 'g'), 'Partner_Before', 'Partner_Company')::jsonb
          where organization_id = $1 and data::text like '%Partner_Before%'`,
        [one.orgId],
      );
      restart();
    };
    const text = { ...fieldBase, label: "Partner Company", dataType: "text" as const };
    await addTestFields(ctx, "Leads", [{ ...text, apiName: "Partner_Before" }]);
    const { id } = await service(ctx).create("Leads", lead("Old", { Partner_Before: "Acme" }));
    await rename(ctx);
    const records = service(ctx, { system: true });
    expect((await records.get("Leads", id)).fields.Partner_Company).toBe("Acme");
    const named = (await records.getModule("Leads")).fields.filter(
      (field) => field.apiName === "Partner_Company",
    );
    expect(named).toMatchObject([{ dataType: "text" }]);
    expect((await records.update("Leads", id, { Partner_Company: "New" })).fields).toMatchObject({
      Partner_Company: "New",
    });
    // A second one of that name is refused as before, also where only the built-in one exists.
    for (const module of ["Leads", "Deals"])
      await expect(
        addTestFields(ctx, module, [{ ...text, apiName: "Partner_Company" }]),
      ).rejects.toMatchObject({ code: "validation" });
    const converted = await records.convertLead(id, {
      account: { create: { Account_Name: "Acme" } },
      contact: { create: { Last_Name: "Old" } },
    } as never);
    expect((await records.get("Accounts", String(converted.accountId))).fields).toMatchObject({
      Partner_Company: null,
    });
    // The same where the account has such a field too: then the text is the organization's to copy.
    const other = context();
    for (const module of ["Leads", "Accounts"])
      await addTestFields(other, module, [{ ...text, apiName: "Partner_Before" }]);
    const { id: second } = await service(other).create(
      "Leads",
      lead("Old", { Partner_Before: "Acme" }),
    );
    await rename(other);
    const { accountId } = await service(other, { system: true }).convertLead(second, {
      account: { create: { Account_Name: "Acme" } },
      contact: { create: { Last_Name: "Old" } },
    } as never);
    const account = await service(other, { system: true }).get("Accounts", String(accountId));
    expect(account.fields.Partner_Company).toBe("Acme");
  });

  it("keeps global sets and what they replaced across a restart, or nothing of it", async () => {
    const ctx = context();
    const sets = () => new GlobalSetService(ctx);
    const values = ["North", "South"].map((label) => ({ label }));
    await service(ctx).getModuleProjection("Leads");
    const id = await sets().create({ name: "Region", values });
    for (const [module, apiName] of [
      ["Leads", "Region"],
      ["Contacts", "Region"],
    ] as const)
      await addTestFields(ctx, module, [
        { ...fieldBase, apiName, label: apiName, dataType: "picklist", globalSet: id },
      ]);
    const { id: record } = await service(ctx).create("Leads", lead("Held", { Region: "North" }));
    const before = snapshot(ctx);
    const south = { value: "South", label: "South" };
    const input = { name: "Region", values: [south], replace: { North: "South" } };
    await expect(
      sets().save(id, 1, { ...input, values: [south, { label: "REFUSE_ME" }] }),
    ).rejects.toThrow();
    expect(snapshot(ctx)).toEqual(before);
    expect(await reopened(ctx)).toEqual(before);
    await sets().save(id, 1, input);
    const after = snapshot(ctx);
    expect(await reopened(ctx)).toEqual(after);
    expect((await service(ctx).get("Leads", record)).fields.Region).toBe("South");
    for (const module of ["Leads", "Contacts"])
      expect(
        (await service(ctx).getModuleProjection(module)).fields.find(
          ({ apiName }) => apiName === "Region",
        ),
      ).toMatchObject({ globalSet: id, picklist: [{ storedValue: "South" }] });
    expect(await sets().read(id)).toMatchObject({ revision: 2, usedIn: [{}, {}] });
  });

  it("works formulas and rollups out again after a restart and stores neither", async () => {
    const ctx = context();
    const calculated = { ...fieldBase, readOnly: true, massUpdate: false };
    await addTestFields(ctx, "Accounts", [
      {
        ...{ ...calculated, apiName: "Total", label: "Total", dataType: "currency" },
        rollup: { module: "Deals", field: "Account_Name", function: "sum", aggregate: "Amount" },
      },
      {
        ...{ ...calculated, apiName: "Double", label: "Double", dataType: "double" },
        formula: { expression: `\${Total} * 2`, blank: "empty" },
      },
    ]);
    const { id } = await service(ctx).create("Accounts", { Account_Name: "Sum" });
    const add = (Amount: number) =>
      service(ctx).create("Deals", {
        ...{ Deal_Name: "D", Stage: "Qualification", Closing_Date: "2026-12-30", Amount },
        Account_Name: { module: "Accounts", id },
      } as RecordInput);
    await add(10);
    restart();
    expect((await service(ctx).get("Accounts", id)).fields).toMatchObject({
      ...{ Total: 10, Double: 20 },
    });
    await add(5);
    restart();
    expect((await service(ctx).get("Accounts", id)).fields).toMatchObject({
      ...{ Total: 15, Double: 30 },
    });
    const stored = readyStore(ctx, () => new Date())
      ?.modules.get("Accounts")
      ?.records.get(id);
    for (const name of ["Total", "Double"]) expect(stored?.fields[name] ?? null).toBeNull();
    // The definitions of both modules are read again before a change is judged.
    await expect(retireTestField(ctx, "Accounts", "Total")).rejects.toThrow('"Double"');
  });

  it("keeps the records of a multi-select lookup after a restart", async () => {
    const ctx = context();
    await addTestFields(ctx, "Accounts", [
      {
        ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true, apiName: "Partners" },
        ...{ label: "Partners", dataType: "multiselectlookup", relatedLabel: "Partner of" },
        lookup: { module: "Contacts" },
      },
    ]);
    const contact = async (Last_Name: string) => ({
      module: "Contacts",
      id: (await service(ctx).create("Contacts", { Last_Name })).id,
    });
    const both = [await contact("Alpha"), await contact("Beta")] as const;
    const { id } = await service(ctx).create("Accounts", { Account_Name: "A", Partners: both });
    restart();
    expect((await service(ctx).get("Accounts", id)).fields.Partners).toEqual([
      { ...both[0], name: "Alpha" },
      { ...both[1], name: "Beta" },
    ]);
    const list = () => service(ctx).links.list("Contacts", both[0].id, "Accounts.Partners");
    expect((await list()).total).toBe(1);
    await service(ctx).links.remove("Contacts", both[0].id, "Accounts.Partners", [id]);
    restart();
    expect((await list()).total).toBe(0);
  });

  it("keeps the rows of a subform, what adds them up and its removed columns", async () => {
    const ctx = context();
    const task = { apiName: "Task", label: "Task", dataType: "text" } as const;
    const hours = { apiName: "Hours", label: "Hours", dataType: "integer" } as const;
    const work = (...columns: SubformFormat["columns"][number][]) =>
      ({ type: "standard", maxRows: 5, reorder: true, columns }) as const;
    await addTestFields(ctx, "Accounts", [
      {
        ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true, apiName: "Work" },
        ...{ label: "Work", dataType: "subform", subform: work(task, hours) },
      } as NewField,
      {
        ...{ ...fieldBase, massUpdate: false, readOnly: true, apiName: "Total", label: "Total" },
        dataType: "double",
        rollup: {
          ...{ module: "Accounts", field: "Work", subform: true },
          ...{ function: "sum", aggregate: "Hours" },
        },
      } as NewField,
    ]);
    const { id } = await service(ctx).create("Accounts", {
      ...{
        Account_Name: "A",
        Work: [
          { Task: "a", Hours: 2 },
          { Task: "b", Hours: 3 },
        ],
      },
    });
    const { fields } = await service(ctx).get("Accounts", id);
    expect(fields.Total).toBe(5);
    restart();
    expect((await service(ctx).get("Accounts", id)).fields).toMatchObject({
      ...{ Work: fields.Work, Total: 5 },
    });
    await retireTestField(ctx, "Accounts", "Total");
    const { fields: known, revision } = await service(ctx).getModuleProjection("Accounts");
    const command = {
      ...{ type: "field.patch", properties: { subform: work(task) } },
      fieldId: known.find((field) => field.apiName === "Work")?.id ?? "",
    } as const;
    const definitions = new CustomizationService(ctx, fixtureCustomizationPort(), true);
    await definitions.execute("Accounts", { expectedRevision: revision, command }, ["field.patch"]);
    restart();
    await openRecordStore(ctx);
    const stored = await service(ctx).getModuleProjection("Accounts");
    expect(stored.fields.find((field) => field.apiName === "Work")?.subform).toEqual({
      ...{ ...work(task), removed: ["Hours"] },
    });
  });

  it("leaves no field behind when the change could not be stored", async () => {
    const ctx = context();
    await openRecordStore(ctx);
    const port = fixtureCustomizationPort();
    await expect(
      port.applyPatch(ctx.orgId, "Leads", 0, { moduleProperties: { pluralLabel: "REFUSE_ME" } }),
    ).rejects.toThrow();
    expect((await service(ctx).getModuleProjection("Leads")).pluralLabel).toBe("Leads");
    expect(port.revision(ctx.orgId, "Leads")).toBe("v1:0");
  });
});

async function someLeads(ctx: OrgContext, count: number): Promise<string[]> {
  const store = readyStore(ctx, () => new Date());
  return [...(store?.modules.get("Leads")?.records.keys() ?? [])].slice(0, count);
}

describe("scoring rules and assignment thresholds", () => {
  const calendar = { timeZone: "Europe/Istanbul", weekStartsOn: 1 };
  const steel = {
    name: "Steel",
    description: "",
    module: "Leads",
    active: true,
    fieldRules: [
      {
        id: "a",
        criteria: {
          rows: [{ field: "Company", comparator: "contains", value: "Steel" }],
          pattern: "1",
        },
        points: 20,
      },
    ],
    signalRules: [{ id: "b", signal: "call_missed", points: -5 }],
  };

  it("keeps rules and scores over a restart, and goes on with an interrupted run", async () => {
    const ctx = context();
    const before = service(ctx);
    const old = await before.create("Leads", lead("Old", { Company: "Steel" }));
    const saved = await new ScoringService(ctx).save(steel);
    const scored = await before.create("Leads", lead("New", { Company: "Steel" }));
    const store = readyStore(ctx, () => new Date());
    if (!store) throw new Error("The store is not open.");
    // As if the process ended right after the run was started.
    await store.transact(() => {
      store.scoringRules = new Map(store.scoringRules).set(saved.id, {
        ...saved,
        run: {
          id: "run",
          startedBy: ctx.userId,
          startedAt: new Date().toISOString(),
          done: 0,
          total: 0,
          cursor: null,
          finishedAt: null,
        },
      });
    });
    restart();
    const scoring = new ScoringService(ctx);
    expect((await service(ctx).get("Leads", scored.id)).fields.Score).toBe(20);
    expect((await service(ctx).get("Leads", old.id)).fields.Score).toBeNull();
    await scoring.resume();
    expect((await service(ctx).get("Leads", old.id)).fields.Score).toBe(20);
    expect((await scoring.get(saved.id)).run?.finishedAt).toEqual(expect.any(String));
    restart();
    await service(ctx).create("Calls", {
      Subject: "Call",
      Call_Type: "Missed",
      Call_Start_Time: "2026-01-05T09:00:00Z",
      Who_Id: { module: "Leads", id: old.id },
    });
    expect((await service(ctx).get("Leads", old.id)).fields.Score).toBe(15);
    const kept = snapshot(ctx);
    restart();
    await openRecordStore(ctx);
    expect(snapshot(ctx)).toEqual(kept);
  });

  it("finishes a count of segments that a restart cut off, and keeps its result", async () => {
    const ctx = context();
    const account = await service(ctx).create("Accounts", { Account_Name: "Buyer" });
    await service(ctx).create("Deals", {
      Deal_Name: "Order",
      Account_Name: { module: "Accounts", id: account.id },
      Stage: "Qualification",
      Closing_Date: "2026-01-05",
      // More than any sample deal, so the best score is certain.
      Amount: 90_000_000,
    });
    const label = { recency: [1, 5], frequency: [1, 5], monetary: [1, 5] };
    const { id } = await new SegmentationService(ctx).save({
      ...{ name: "Buyers", description: "", module: "Accounts", criteria: null },
      ...{ source: "Deals", sourceCriteria: null, link: "Account_Name" },
      ...{ recencyField: "Closing_Date", frequencyField: null, monetaryField: "Amount" },
      ...{ maxScore: 5, method: "automatic" },
      bounds: { recency: [], frequency: [], monetary: [] },
      labels: [{ id: "all", name: "Everybody", ...label }],
    });
    const store = readyStore(ctx, () => new Date());
    if (!store) throw new Error("Store missing");
    // The count is published and stored, and the process ends before its first part.
    const published = new SegmentationService(ctx);
    const running = vi.spyOn(published, "resume").mockResolvedValue();
    await published.publish(id);
    expect(running).toHaveBeenCalled();
    restart();
    expect((await service(ctx).get("Accounts", account.id)).fields.Segment__s).toBeNull();
    const after = new SegmentationService(ctx);
    expect((await after.get(id)).run?.finishedAt).toBeNull();
    await after.resume();
    restart();
    expect((await service(ctx).get("Accounts", account.id)).fields).toMatchObject({
      Segment__s: "Everybody",
      Monetary_Score__s: 5,
    });
    const kept = snapshot(ctx);
    restart();
    await openRecordStore(ctx);
    expect(snapshot(ctx)).toEqual(kept);
  });

  it("finishes a calculation of account labels that a restart cut off", async () => {
    const ctx = context();
    const account = await service(ctx).create("Accounts", {
      Account_Name: "Buyer",
      Industry: "Technology",
    });
    const criteria = (value: string) => ({
      rows: [{ field: "Industry", comparator: "equal" as const, value: [value] }],
      pattern: "1",
    });
    const first = new AbmService(ctx);
    const running = vi.spyOn(first, "resume").mockResolvedValue();
    await first.save(
      {
        mapping: {
          accounts: { module: "Accounts", industry: "Industry", location: null },
          contacts: { module: "Contacts", link: "Account_Name" },
          deals: {
            ...{ module: "Deals", link: "Account_Name" },
            ...{ date: "Closing_Date", amount: "Amount" },
          },
          products: null,
        },
        entry: { mode: "all", criteria: null },
        rfm: null,
        firmographics: {
          labels: [
            { id: "tech", name: "Technology", criteria: criteria("Technology") },
            { id: "bank", name: "Consulting", criteria: criteria("Consulting") },
          ],
        },
        engagement: null,
      },
      null,
    );
    const { id } = await first.saveSegment({
      ...{ name: "Focus", description: "" },
      labels: { rfm: [], firmographics: ["tech"], engagement: [] },
    });
    expect(running).toHaveBeenCalled();
    restart();
    expect((await service(ctx).get("Accounts", account.id)).fields.ABM_Segments__s).toBeNull();
    await new AbmService(ctx).resume();
    restart();
    expect((await service(ctx).get("Accounts", account.id)).fields).toMatchObject({
      ABM_Firmographics__s: "Technology",
      ABM_Segments__s: "Focus",
    });
    const kept = snapshot(ctx);
    restart();
    await openRecordStore(ctx);
    expect(snapshot(ctx)).toEqual(kept);
    await new AbmService(ctx).removeSegment(id);
    restart();
    expect((await service(ctx).get("Accounts", account.id)).fields.ABM_Segments__s).toBeNull();
  });

  it("keeps a limit exact for simultaneous records and over a restart", async () => {
    const ctx = context();
    const listMemberIds = async () => [ctx.userId, "ann", "dora"];
    const thresholds = () =>
      new ThresholdService(ctx, { listMemberIds, calendar: async () => calendar });
    const saved = await thresholds().save({
      module: "Leads",
      active: true,
      period: "month",
      users: [{ userId: "ann", max: 5 }],
      backlog: null,
      defaultAssigneeId: "dora",
      exemption: null,
      applyTo: { workflow: true, api: true },
      redistribution: null,
    });
    const give = async () =>
      (
        await service(ctx, { listMemberIds }).create("Leads", lead("L", { Owner: "ann" }), {
          assignment: { ruleId: "rule", channel: "rule", calendar },
        })
      ).fields.Owner;
    const first = await Promise.all([give(), give(), give()]);
    restart();
    const then = await Promise.all(Array.from({ length: 12 }, give));
    expect([...first, ...then].filter((owner) => owner === "ann")).toHaveLength(5);
    restart();
    expect(await thresholds().stats(saved.id)).toMatchObject({
      waiting: 10,
      users: [{ userId: "ann", assigned: 5, remaining: 0 }],
    });
  });
});
