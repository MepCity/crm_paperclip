import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { closeDb, createDb, type Database } from "@crm/db";
import { createRecordStoreRepository, type RecordStoreRepository } from "@crm/db/record-store";
import { createTenantDatabase } from "@crm/db/tenancy";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProcessKind } from "../../approvals/types";
import type { OrgContext } from "../../tenancy/types";
import { addTestMember, createTestOrganization } from "../../testing";
import { createTransferService } from "../../transfer/service";
import { createRenderToken, submitWebform } from "../../webforms";
import { createWebformService } from "../../webforms/service";
import { createFixtureRecordService, openRecordStore } from "../fixture";
import { forgetRecordStoresForTests } from "../fixture/open-store";
import { approvals, journeys, realObserver } from "./crash-probe/observers";
import type { CrashPoint, WriterInput } from "./crash-probe/writer";
import { createRecordPersistence, installRecordPersistence, recoverPendingWrites } from "./index";

let admin: pg.Client;
let db: Database;
let appUrl: string;
let real: RecordStoreRepository;
let repository: RecordStoreRepository;
let log: { mockRestore(): void };

beforeAll(async () => {
  admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  // Fails like an outage while a request for this label is stored.
  await admin.query(`create function refuse_request() returns trigger language plpgsql as $$
    begin
      if new.record_label like '%REFUSE_ME%' then raise exception 'refused'; end if;
      return new;
    end $$;
    create trigger refuse_request before insert on approval_requests
      for each row execute function refuse_request();`);
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "crm_app";
  url.password = "test-runtime";
  appUrl = url.toString();
  db = createDb(appUrl);
  real = createRecordStoreRepository(await createTenantDatabase(db.$client, []));
});
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  repository = { ...real };
  installRecordPersistence(
    createRecordPersistence({
      repository: async () => repository,
      demoRecords: false,
      firstUser: async (ctx) => ctx.userId,
      writeObserver: realObserver,
    }),
  );
});
afterEach(async () => {
  await admin.query("alter table approval_requests enable trigger refuse_request");
  forgetRecordStoresForTests();
  log.mockRestore();
});
afterAll(async () => {
  installRecordPersistence(undefined);
  if (db) await closeDb(db);
  await admin?.end();
});

const service = (ctx: OrgContext) =>
  createFixtureRecordService(ctx, { writeObserver: realObserver(ctx) });
const lead = (Last_Name: string) => ({ Last_Name, Company: "Example" });
async function rows(sql: string, ctx: OrgContext) {
  return (await admin.query(sql, [ctx.orgId])).rows;
}
const requests = (ctx: OrgContext) =>
  rows(
    "select record_id, record_label, status from approval_requests where organization_id = $1 order by record_label",
    ctx,
  );
const pending = async (ctx: OrgContext) =>
  (
    await rows(
      "select 1 from record_store_entries where organization_id = $1 and kind = 'event'",
      ctx,
    )
  ).length;
const count = async (table: string, ctx: OrgContext) =>
  Number((await rows(`select count(*) as n from ${table} where organization_id = $1`, ctx))[0].n);
async function leads(ctx: OrgContext) {
  const stored = await rows(
    `select entry_key as id, data->'fields'->>'Last_Name' as name from record_store_entries
     where organization_id = $1 and kind = 'record' and module = 'Leads' order by entry_key`,
    ctx,
  );
  return stored as { id: string; name: string }[];
}
const loaded = async (ctx: OrgContext, id: string) => {
  forgetRecordStoresForTests();
  return (await service(ctx).get("Leads", id)).fields;
};

/** An organization where every new lead needs an approval by a second member. */
async function organization(kind: ProcessKind = "approval") {
  const { ctx } = await createTestOrganization();
  const approver = await addTestMember(ctx, "member");
  const process = await approvals.processes.create(ctx, kind, {
    name: "Every lead",
    module: "Leads",
    trigger: "create",
    steps: [
      { name: "Check", approvers: { kind: "users", refs: [approver.ctx.userId] }, rule: "any" },
    ],
  } as never);
  await approvals.processes.update(ctx, kind, process.id, { active: true });
  await openRecordStore(ctx);
  return ctx;
}
/** A journey that creates a task at once and leaves its first state when the lead is created. */
async function journey(ctx: OrgContext) {
  const created = await journeys.createJourney(ctx, { name: "Welcome", module: "Leads" });
  const task = (id: string) => ({
    id,
    kind: "task",
    timing: "immediate",
    subject: id,
    dueOffsetDays: 1,
    priority: "High",
  });
  await journeys.updateJourneyDraft(ctx, created.id, {
    states: [
      { id: "start", name: "Start", isStart: true, actions: [task("first")], deadline: null },
      { id: "next", name: "Next", isStart: false, actions: [task("second")], deadline: null },
    ],
    transitions: [
      {
        id: "enter",
        from: "start",
        to: "next",
        trigger: "record_created",
        criteria: null,
        actions: [],
      },
    ],
  } as never);
  await journeys.publishJourney(ctx, created.id);
}
async function writer(input: Omit<WriterInput, "url">) {
  const child: ChildProcess = spawn(
    process.execPath,
    [
      createRequire(import.meta.url).resolve("tsx/cli"),
      fileURLToPath(new URL("./crash-probe/writer.ts", import.meta.url)),
      JSON.stringify({ ...input, url: appUrl }),
    ],
    { env: process.env, stdio: ["pipe", "pipe", "inherit"] },
  );
  if (!child.stdout) throw new Error("The writer has no output.");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const ended = once(child, "exit");
  if ((await lines.next()).value !== "ready") throw new Error("The writer did not start.");
  return {
    async finish(): Promise<string[] | undefined> {
      child.stdin?.write("go\n");
      const answer = await lines.next();
      await ended;
      return answer.done ? undefined : JSON.parse(answer.value);
    },
  };
}
const recover = (ctx: OrgContext) =>
  recoverPendingWrites({
    repository: async () => repository,
    organizations: async () => [ctx.orgId],
  });

describe("a refused approval request", () => {
  const importing = (ctx: OrgContext, names: string[]) => {
    const transfers = createTransferService({
      records: service,
      authorize: async () => {},
      listActors: async () => [{ id: ctx.userId, name: "Member" }],
    });
    return (async () => {
      const { uploadId } = await transfers.previewImport(ctx, "Leads", {
        name: "leads.csv",
        charset: "UTF-8",
        bytes: new TextEncoder().encode(
          ["Last Name,Company", ...names.map((name) => `${name},A`)].join("\n"),
        ),
      });
      return transfers.runImport(ctx, "Leads", uploadId, {
        mode: "add",
        mapping: [
          { column: 0, field: "Last_Name" },
          { column: 1, field: "Company" },
        ],
        defaults: [],
        ignoreEmptyOnUpdate: false,
      } as never);
    })();
  };

  it("leaves neither records nor requests of an import, and never gives an id out again", async () => {
    const ctx = await organization();
    const first = await service(ctx).create("Leads", lead("First"));
    await expect(importing(ctx, ["One", "REFUSE_ME", "Three"])).rejects.toThrow(
      "could not be submitted",
    );
    expect(await leads(ctx)).toEqual([{ id: first.id, name: "First" }]);
    expect(await requests(ctx)).toHaveLength(1);
    // The three refused rows used three ids, also for a process that starts now.
    forgetRecordStoresForTests();
    const next = await service(ctx).create("Leads", lead("Unrelated"));
    expect(BigInt(next.id)).toBe(BigInt(first.id) + 4n);
    expect(await requests(ctx)).toEqual([
      { record_id: first.id, record_label: "First", status: "pending" },
      { record_id: next.id, record_label: "Unrelated", status: "pending" },
    ]);
    expect(await pending(ctx)).toBe(0);
  });

  it("gives every imported record its request", async () => {
    const ctx = await organization();
    expect((await importing(ctx, ["One", "Two", "Three"])).counts.created).toBe(3);
    expect((await requests(ctx)).map((row) => row.record_label)).toEqual(["One", "Three", "Two"]);
  });

  it("is not visible to readers while it is decided", async () => {
    const ctx = await organization();
    const seen: string[][] = [];
    const commit = repository.commit;
    repository.commit = async (...args) => {
      seen.push(
        (await service(ctx).search({ text: "REFUSE_ME", modules: ["Leads"] })).flatMap((group) =>
          group.records.map((record) => record.id),
        ),
      );
      return commit(...args);
    };
    await expect(service(ctx).create("Leads", lead("REFUSE_ME"))).rejects.toThrow();
    expect(seen).toEqual([[], []]);
  });

  /** The record may not be used without its request; the request follows when it can. */
  async function expectLockedThenSubmitted(ctx: OrgContext) {
    const [stored] = (await leads(ctx)).filter((row) => row.name === "REFUSE_ME");
    const id = String(stored?.id);
    await expect(service(ctx).update("Leads", id, { City: "X" })).rejects.toMatchObject({
      code: "record_locked_for_approval",
    });
    await expect(service(ctx).delete("Leads", [id])).rejects.toMatchObject({
      code: "record_locked_for_approval",
    });
    await admin.query("alter table approval_requests disable trigger refuse_request");
    forgetRecordStoresForTests();
    await recover(ctx);
    await vi.waitFor(async () => expect(await pending(ctx)).toBe(0));
    expect(await requests(ctx)).toEqual([
      { record_id: id, record_label: "REFUSE_ME", status: "pending" },
    ]);
  }

  it("keeps the record locked when the database is also down for the undo", async () => {
    const ctx = await organization();
    const commit = repository.commit;
    let calls = 0;
    repository.commit = async (...args) => {
      calls += 1;
      if (calls === 2) throw new Error("database down");
      return commit(...args);
    };
    await expect(service(ctx).create("Leads", lead("REFUSE_ME"))).rejects.toMatchObject({
      code: "record_locked_for_approval",
    });
    await expectLockedThenSubmitted(ctx);
  });

  it("keeps the record locked when another process wrote before the undo", async () => {
    const ctx = await organization();
    const commit = repository.commit;
    let calls = 0;
    repository.commit = async (...args) => {
      calls += 1;
      if (calls === 2) await foreignLead(ctx);
      return commit(...args);
    };
    await expect(service(ctx).create("Leads", lead("REFUSE_ME"))).rejects.toMatchObject({
      code: "record_locked_for_approval",
    });
    expect((await leads(ctx)).map((row) => row.name).sort()).toEqual(["REFUSE_ME", "Theirs"]);
    await expectLockedThenSubmitted(ctx);
  });

  it("runs before any observer that edits the record, so the undo is complete", async () => {
    const ctx = await organization();
    await journey(ctx);
    const records = service(ctx);
    await expect(
      records.atomically?.(async () => {
        await records.create("Leads", lead("One"));
        await records.create("Leads", lead("REFUSE_ME"));
      }),
    ).rejects.toThrow("could not be submitted");
    expect(await leads(ctx)).toEqual([]);
    expect(await requests(ctx)).toEqual([]);
    expect(await count("journey_instances", ctx)).toBe(0);
  });
});

/** What another server process would commit now. */
async function foreignLead(ctx: OrgContext) {
  const stored = await real.load(ctx.orgId);
  const json = JSON.stringify({ id: "777", fields: { Last_Name: "Theirs", Email: "a@b.test" } });
  await real.commit(ctx.orgId, stored?.revision ?? 0, {
    upserts: [{ kind: "record", module: "Leads", key: "777", json }],
    deletes: [],
  });
}

describe("two processes", () => {
  it("stores a web form lead although another process wrote in between", async () => {
    const { ctx } = await createTestOrganization();
    await openRecordStore(ctx);
    const forms = createWebformService();
    const form = await forms.createForm(ctx, { name: "Contact", module: "Leads" });
    const field = (fieldApiName: string) => ({
      fieldApiName,
      label: fieldApiName,
      required: true,
      hidden: false,
    });
    await forms.updateDraft(ctx, form.id, {
      fields: [field("Last_Name"), field("Company")],
      settings: {
        buttonLabel: "Send",
        ownerKind: "user",
        ownerRef: ctx.userId,
        notifyOwner: false,
        acknowledgement: { kind: "message", text: "Thanks" },
        challenge: false,
        restrictLocations: false,
        captureAttribution: false,
        approval: "none",
        doubleOptIn: false,
      },
    } as never);
    const published = await forms.publish(ctx, form.id);
    const { publicKey } = await forms.regeneratePublicKey(ctx, form.id);
    const send = (name: string) =>
      submitWebform({
        publicKey,
        data: {
          _token: createRenderToken({
            orgId: ctx.orgId,
            formId: form.id,
            versionId: String(published.publishedVersion?.id),
            issuedAt: Date.now() - 10_000,
          } as never),
          _hp: "",
          Last_Name: name,
          Company: "V",
        },
        isHostedRoute: true,
        ip: "192.0.2.1",
      } as never);
    await foreignLead(ctx);
    expect((await send("Visitor")).outcome).toBe("accepted");
    expect((await leads(ctx)).map((row) => row.name).sort()).toEqual(["Theirs", "Visitor"]);

    // Still behind after every attempt: an error, never a "Thanks" without a lead.
    const { RecordStoreStaleError } = await import("@crm/db/record-store");
    repository.commit = async () => {
      throw new RecordStoreStaleError("behind");
    };
    await expect(send("Unlucky")).rejects.toMatchObject({ code: "records_changed" });
  });

  it("keeps the writes of both under contention, each with one request", async () => {
    const ctx = await organization();
    const names = (prefix: string) => Array.from({ length: 12 }, (_, index) => `${prefix}${index}`);
    const [a, b] = await Promise.all([
      writer({ ctx, names: names("a") }),
      writer({ ctx, names: names("b") }),
    ]);
    const [first, second] = await Promise.all([a.finish(), b.finish()]);
    const ids = [...(first ?? []), ...(second ?? [])];
    expect(new Set(ids).size).toBe(24);
    const stored = await leads(ctx);
    expect(stored.map((row) => row.id).sort()).toEqual([...ids].sort());
    expect(stored.map((row) => row.name).sort()).toEqual([...names("a"), ...names("b")].sort());
    expect((await requests(ctx)).map((row) => row.record_id).sort()).toEqual([...ids].sort());
    expect(await pending(ctx)).toBe(0);
  }, 60_000);
});

describe("a killed process", () => {
  it.each<CrashPoint>(["record-stored", "journey-task-stored", "observers-done"])(
    "loses and repeats nothing after a kill at %s",
    async (crash) => {
      const ctx = await organization();
      await journey(ctx);
      forgetRecordStoresForTests();
      const child = await writer({ ctx, names: ["Survivor"], crash });
      expect(await child.finish()).toBeUndefined();
      expect(await pending(ctx)).toBe(1);

      await recover(ctx);
      await vi.waitFor(async () => expect(await pending(ctx)).toBe(0), 10_000);
      const [stored] = await leads(ctx);
      const once = async () => {
        expect(await requests(ctx)).toEqual([
          { record_id: stored?.id, record_label: "Survivor", status: "pending" },
        ]);
        expect(await count("approval_actions", ctx)).toBe(1);
        expect(await count("notifications", ctx)).toBe(1);
        expect(await count("journey_instances", ctx)).toBe(1);
        expect(await count("journey_transition_runs", ctx)).toBe(1);
        const tasks = await rows(
          `select data->'fields'->>'Subject' as subject from record_store_entries
           where organization_id = $1 and kind = 'record' and module = 'Tasks' order by 1`,
          ctx,
        );
        expect(tasks.map((row) => row.subject)).toEqual(["first", "second"]);
      };
      await once();
      // The client repeats the request whose answer it never got.
      const again = await service(ctx).create("Leads", lead("Survivor"), {
        idempotencyKey: "writer:Survivor",
      });
      expect(again.id).toBe(stored?.id);
      await once();
    },
    60_000,
  );

  it("tells the observers about a delete whose process ended", async () => {
    const ctx = await organization();
    await journey(ctx);
    const { id } = await service(ctx).create("Leads", lead("Leaving"));
    await admin.query(
      "update approval_requests set status = 'approved', decided_at = now() where organization_id = $1",
      [ctx.orgId],
    );
    const commit = repository.commit;
    repository.commit = async (orgId, revision, changes) => {
      if (changes.deletes.some((row) => row.kind === "event")) throw new Error("ended");
      const next = await commit(orgId, revision, changes);
      return next;
    };
    vi.spyOn(journeys, "handleRecordDelete").mockRejectedValueOnce(new Error("ended"));
    await service(ctx).delete("Leads", [id]);
    expect(
      (await rows("select status from journey_instances where organization_id = $1", ctx))[0],
    ).toEqual({ status: "active" });
    repository.commit = commit;
    forgetRecordStoresForTests();
    await recover(ctx);
    await vi.waitFor(async () => expect(await pending(ctx)).toBe(0));
    expect(
      (await rows("select status from journey_instances where organization_id = $1", ctx))[0],
    ).toEqual({ status: "stopped" });
  });
});

it("finishes a failed delivery with the next write", async () => {
  const ctx = await organization();
  await journey(ctx);
  const failing = vi.spyOn(journeys, "handleRecordEvent").mockRejectedValueOnce(new Error("down"));
  const { id } = await service(ctx).create("Leads", lead("Later"));
  expect(await count("journey_instances", ctx)).toBe(0);
  expect(await pending(ctx)).toBe(1);
  // Waiting for a journey does not lock the record.
  await service(ctx).update("Leads", id, { City: "Open" });
  await vi.waitFor(async () => expect(await pending(ctx)).toBe(0), 5_000);
  expect(await count("journey_instances", ctx)).toBe(1);
  expect(await requests(ctx)).toHaveLength(1);
  expect((await loaded(ctx, id)).City).toBe("Open");
  failing.mockRestore();
});

describe("a server that stops while a quote becomes a sales order", () => {
  async function quote(ctx: OrgContext) {
    const records = service(ctx);
    const product = await records.create("Products", { Product_Name: "Part", Unit_Price: 10 });
    const account = await records.create("Accounts", { Account_Name: "Buyer" });
    const { id } = await records.create("Quotes", {
      Subject: "Q",
      Account_Name: { module: "Accounts", id: account.id },
      Quoted_Items: [
        { Product_Name: { module: "Products", id: product.id }, Quantity: 4, List_Price: 10 },
      ],
    });
    return { id, product: product.id };
  }
  const state = async (ctx: OrgContext, product: string) => {
    forgetRecordStoresForTests();
    const records = service(ctx);
    const orders = await records.list("Sales_Orders", {
      viewId: "all-sales-orders",
      page: 1,
      perPage: 10,
    });
    const demand = (await records.get("Products", product)).fields.Qty_in_Demand ?? 0;
    return [orders.records.length, demand];
  };

  it.each([
    ["order-not-stored", [0, 0]],
    ["order-stored", [1, 4]],
  ] as const)(
    "%s: the order and its demand are both there or both missing",
    async (crash, both) => {
      const { ctx } = await createTestOrganization();
      const made = await quote(ctx);
      const probe = await writer({ ctx, names: [], convert: made.id, crash });
      expect(await probe.finish()).toBeUndefined();
      expect(await state(ctx, made.product)).toEqual(both);
      // Trying again completes the first case and is refused in the second.
      const again = service(ctx).convertDocument("Quotes", made.id, "Sales_Orders");
      if (crash === "order-not-stored") await again;
      else await expect(again).rejects.toMatchObject({ code: "conflict" });
      expect(await state(ctx, made.product)).toEqual([1, 4]);
    },
    60_000,
  );

  it("two servers that convert the same quote make one order", async () => {
    const { ctx } = await createTestOrganization();
    const made = await quote(ctx);
    const probe = await writer({ ctx, names: [], convert: made.id });
    const own = service(ctx)
      .convertDocument("Quotes", made.id, "Sales_Orders")
      .then(
        () => 1,
        () => 0,
      );
    const other = await probe.finish().catch(() => undefined);
    expect((await own) + (other ? 1 : 0)).toBe(1);
    expect(await state(ctx, made.product)).toEqual([1, 4]);
  }, 60_000);
});
