import { randomUUID } from "node:crypto";
import type { FieldValue, RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { serializeExactCsv } from "@crm/core/transfer/csv";
import type {
  ImportJob,
  ImportPreview,
  ImportSettings,
  TransferModule,
} from "@crm/core/transfer/types";
import { serializeXlsx, sourceCell } from "@crm/core/transfer/xlsx";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translator } from "@/i18n/catalogs";
import { createTransferLocale } from "@/lib/api/transfer-locale";
import { createTransferService } from "../../../../../../../packages/core/src/transfer/service";
import { createMemoryTransferStore } from "../../../../../../../packages/core/src/transfer/store";
import { refusedRowsFile } from "./issues";

afterEach(() => vi.restoreAllMocks());

/** Numbers as people write them here: `1.234,5`. */
const FORMAT = {
  locale: "tr-TR",
  timeZone: "Europe/Istanbul",
  decimalSeparator: ",",
  groupSeparator: ".",
} as const;
const t = translator("tr");
type Row = string[];
interface File {
  name: string;
  body: Uint8Array | string;
}
const LONG = 32_768;
const WHOLE = { partMs: 1e12, sharedPartMs: 1e12 };
const PARTS = { partMs: 1, sharedPartMs: 1 };

function organization(limits = WHOLE) {
  const ctx = {
    ...{ orgId: randomUUID(), orgSlug: "again", orgName: "Example", userId: "importer" },
    role: "admin" as const,
  };
  const store = createMemoryTransferStore();
  const records = createFixtureRecordService(ctx);
  /** `failAt`: the part after whose rows this server dies. */
  const server = (failAt?: number, late = 0) =>
    createTransferService({
      records: (context) => createFixtureRecordService(context),
      authorize: async () => {},
      listActors: async () => [{ id: ctx.userId, name: "Importer" }],
      locale: async () => createTransferLocale("tr"),
      timeZone: () => FORMAT.timeZone,
      numberFormat: async () => FORMAT,
      now: () => new Date(Date.now() + late),
      limits,
      store: {
        ...store,
        async storePart(...input) {
          if (input[2].part === failAt) throw new Error("The server died");
          return store.storePart(...input);
        },
        async releaseImport(...input) {
          if (failAt === undefined) await store.releaseImport(...input);
        },
      },
    });
  const preview = (module: TransferModule, { name, body }: File) =>
    server().previewImport(ctx, module, {
      ...{ name, charset: "UTF-8" },
      bytes: typeof body === "string" ? new TextEncoder().encode(body) : body,
    });
  /** Runs an import, which another server goes on with when the first one dies. */
  const run = async (
    module: TransferModule,
    file: File,
    settings: Partial<ImportSettings> = {},
    failAt?: number,
  ) => {
    const first = server(failAt);
    const upload: ImportPreview = await first.previewImport(ctx, module, {
      ...{ name: file.name, charset: "UTF-8" },
      bytes: typeof file.body === "string" ? new TextEncoder().encode(file.body) : file.body,
    });
    const work = () =>
      first.runImport(ctx, module, upload.uploadId, {
        ...{ mode: "add", ignoreEmptyOnUpdate: false, defaults: [] },
        mapping: upload.suggestedMapping,
        ...settings,
      });
    // Every look at the clock ends a part, where the parts are short.
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => {
      now += 1_000;
      return now;
    });
    try {
      if (failAt === undefined) return await work();
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const died = await work().then(
        () => false,
        () => true,
      );
      log.mockRestore();
      expect(died).toBe(true);
      const second = server(undefined, 120_000);
      return await vi.waitFor(async () => {
        const [job] = await second.listImports(ctx);
        if (!job || job.status === "running") throw new Error("The import still runs.");
        return job;
      });
    } finally {
      clock.mockRestore();
    }
  };
  const refused = async (job: ImportJob): Promise<File & { rows: Row[]; missing: number }> => {
    const rows = await server().refusedRows(ctx, job.id);
    const file = refusedRowsFile(rows, job, t, FORMAT);
    return { ...file, rows: rows.rows.map(({ cells }) => cells), missing: rows.missing ?? 0 };
  };
  const all = async (module: string) => {
    const view = (await records.listViews(module)).find(({ isDefault }) => isDefault);
    const page = { viewId: view?.id ?? "", page: 1, perPage: 100 };
    return (await records.list(module, page)).records;
  };
  return { ctx, records, server, preview, run, refused, all };
}
type Organization = ReturnType<typeof organization>;

const csv = (headers: Row, rows: Row[]): File => ({
  name: "rows.csv",
  body: serializeExactCsv(headers, rows),
});
const xlsx = (headers: Row, rows: Row[], kinds: number[][] = []): File => ({
  name: "rows.xlsx",
  body: serializeXlsx("Rows", [
    { cells: headers },
    ...rows.map((cells, row) => ({
      cells: cells.map((text, column) => sourceCell(text, kinds[row]?.[column])),
    })),
  ]),
});
const link = (module: string, id: string): FieldValue => ({ module, id });

describe("an empty cell", () => {
  it.each(["", "  ", "\u00a0"])("of %j is the same everywhere", async (empty) => {
    const { run, records, all } = organization();
    const account = await records.create("Accounts", { Account_Name: "Example" });
    const stage = {
      ...{ Stage: "Qualification", Closing_Date: "2027-01-01" },
      Account_Name: account.id,
    };
    await run("Deals", csv(["Deal_Name", "Amount"], [["A", empty]]), {
      defaults: Object.entries(stage).map(([field, value]) => ({ field, value })),
      mapping: [
        { column: 0, field: "Deal_Name" },
        { column: 1, field: "Amount", format: "comma-dot", replaceEmptyWith: "1,234" },
      ],
    });
    const deal = (await all("Deals")).find(({ fields }) => fields.Deal_Name === "A");
    expect(deal?.fields.Amount).toBe(1.234);
    // What is chosen for the empty cells is no value either when it is only spaces.
    const { id } = await records.create("Deals", {
      ...stage,
      Account_Name: link("Accounts", account.id),
      ...{ Deal_Name: "B", Amount: 5 },
    });
    await run("Deals", csv(["Deal_Name", "Amount", "Description"], [["B", empty, "new"]]), {
      ...{ mode: "update", matchField: "Deal_Name", ignoreEmptyOnUpdate: true },
      mapping: [
        { column: 0, field: "Deal_Name" },
        { column: 1, field: "Amount", replaceEmptyWith: " " },
        { column: 2, field: "Description" },
      ],
    });
    expect((await records.get("Deals", id)).fields).toMatchObject({
      Amount: 5,
      Description: "new",
    });
  });
});

describe("the person of an activity", () => {
  async function people(limits?: typeof WHOLE) {
    const all = organization(limits);
    const { records } = all;
    const [a, b] = [
      await records.create("Accounts", { Account_Name: "A" }),
      await records.create("Accounts", { Account_Name: "B" }),
    ];
    const contact = (account: string, more: RecordInput) =>
      records.create("Contacts", {
        ...{ Last_Name: "T901", Account_Name: link("Accounts", account) },
        ...more,
      });
    const task = (subject: string, account: string, name: string) => [subject, account, name];
    const headers = ["Subject", "What_Id", "Who_Id"];
    const linked = async () =>
      Object.fromEntries(
        (await all.all("Tasks")).map(({ fields }) => [
          String(fields.Subject),
          (fields.Who_Id as { id: string } | null)?.id,
        ]),
      );
    return { ...all, a, b, contact, task, headers, linked };
  }

  it("is one of the account it names, however the name is written there", async () => {
    const { a, b, contact, task, headers, linked, run } = await people();
    const titled = await contact(a.id, { Salutation: "Mr." });
    const plain = await contact(b.id, {});
    await run("Tasks", csv(headers, [task("one", "A", "T901"), task("two", "B", "T901")]));
    expect(await linked()).toMatchObject({ one: titled.id, two: plain.id });
  });

  it("is who has the name and the account when the row is read", async () => {
    const { ctx, a, b, contact, task, headers, linked, run } = await people(PARTS);
    const one = await contact(a.id, { Salutation: "Mr." });
    const two = await contact(b.id, { Salutation: "Mr." });
    const rows = Array.from({ length: 40 }, (_, index) =>
      task(`task ${index}`, "A", index % 2 ? "Mr. T901" : "Dr. T901"),
    );
    const job = run("Tasks", csv(headers, rows));
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
    const writer = createFixtureRecordService({ ...ctx, userId: "writer" });
    await writer.atomically(async () => {
      await writer.update("Contacts", one.id, { Account_Name: link("Accounts", b.id) });
      await writer.update("Contacts", two.id, { Account_Name: link("Accounts", a.id) });
    });
    expect((await job).counts.warnings).toBeUndefined();
    const found = await linked();
    const ids = rows.map(([subject = ""]) => found[subject]);
    const turned = ids.indexOf(two.id);
    expect(turned).toBeGreaterThan(0);
    expect(ids).toEqual(ids.map((_, index) => (index < turned ? one.id : two.id)));
  });
});

describe("an import that another server goes on with", () => {
  const names = Array.from({ length: 14 }, (_, index) => (index ? `Person ${index}` : ""));
  const headers = ["Last_Name", "Company", "Description"];
  const rows = names.map((name, index) => [name, "C", index ? `2027-01-${index + 10}` : "123"]);
  const kinds = rows.map((_, index) => [0, 0, index ? 2 : 1]);
  const cards = `BEGIN:VCARD\nVERSION:3.0\nNOTE:nobody\nEND:VCARD\n${names
    .slice(1)
    .map((name) => `BEGIN:VCARD\nVERSION:3.0\nN:${name}\nFN:${name}\nORG:C\nEND:VCARD\n`)
    .join("")}`;
  it.each([csv(headers, rows), xlsx(headers, rows, kinds), { name: "cards.vcf", body: cards }])(
    "ends like one that nothing happened to: $name",
    async (file) => {
      const result = async (limits: typeof WHOLE, failAt?: number) => {
        const { ctx, run, all, server } = organization(limits);
        const { id, createdAt: _at, createdBy: _by, ...job } = await run("Leads", file, {}, failAt);
        const refused = await server().refusedRows(ctx, id);
        return { job, refused, names: (await all("Leads")).map(({ fields }) => fields.Last_Name) };
      };
      const whole = await result(WHOLE);
      expect(whole.job.counts).toMatchObject({ created: 13, errors: 1 });
      expect(whole.refused.rows).toHaveLength(1);
      for (const failAt of [2, 6]) expect(await result(PARTS, failAt)).toEqual(whole);
    },
  );
});

describe("the file of the rows that were not taken", () => {
  it("holds every row there is room for and says how many there was none for", async () => {
    const { run, refused } = organization();
    const headers = ["Company", ...Array.from({ length: 9 }, (_, index) => `Text ${index}`)];
    const rowsOf = (length: number) =>
      Array.from({ length: 5_000 }, () => ["", ...Array<string>(9).fill("x".repeat(length))]);
    const mapping = [{ column: 0, field: "Company" }];
    const defaults = [{ field: "Last_Name", value: "Somebody" }];
    const kept = async (length: number) => {
      const { rows, missing } = await refused(
        await run("Leads", xlsx(headers, rowsOf(length)), { mapping, defaults }),
      );
      return [rows.length, missing];
    };
    expect(await kept(106)).toEqual([5_000, 0]);
    const [some = 0, others = 0] = await kept(120);
    expect(some).toBeLessThan(5_000);
    expect(some + others).toBe(5_000);
  }, 60_000);

  it("can be uploaded again and again, however wide the first one was", async () => {
    const { run, refused, preview } = organization();
    const headers = ["Last_Name", ...Array.from({ length: 499 }, (_, index) => `Column ${index}`)];
    const mapping = [{ column: 0, field: "Last_Name" }];
    const defaults = [{ field: "Company", value: "C" }];
    const first = csv(headers, [["", ...headers.slice(1)]]);
    let file = await refused(await run("Leads", first, { mapping, defaults }));
    const { rows } = file;
    for (let i = 0; i < 2; i++) {
      expect((await preview("Leads", file)).headers).toHaveLength(501);
      file = await refused(await run("Leads", file, { mapping, defaults }));
      expect(file.rows).toEqual(rows);
    }
    const wide = csv([...headers, "One more"], [Array<string>(501).fill("x")]);
    await expect(preview("Leads", wide)).rejects.toMatchObject({ code: "too_many_columns" });
  });

  it("is never larger than a file that can be uploaded", async () => {
    const { run, refused, preview } = organization();
    const headers = ["Last_Name", ...Array.from({ length: 99 }, (_, index) => `Column ${index}`)];
    const rows = Array.from({ length: 3_500 }, () => ["", ...Array<string>(99).fill("1")]);
    const job = await run("Leads", csv(headers, rows), {
      mapping: [{ column: 0, field: "Last_Name" }],
      defaults: [{ field: "Company", value: "C" }],
    });
    const file = await refused(job);
    expect(file.rows).toHaveLength(3_500);
    expect((await preview("Leads", file)).rowCount).toBe(3_500);
  }, 60_000);
});

/** The same numbers for the same seed, so that a failure can be looked at again. */
function mulberry32(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe("random rows", () => {
  const EMPTY = ["", " ", "   ", "\u00a0", "\t "];
  /** A field with the cells a column for it may hold: a text, and what kind of cell it is. */
  const COLUMNS: Record<string, readonly (readonly [string, number])[]> = {
    Deal_Name: [
      ["Same", 0],
      ["Same", 0],
      ["Öther", 0],
      [" Spaced ", 0],
      ["00123", 1],
      ["12", 0],
    ],
    Account_Name: [
      ["Ada Ltd", 0],
      ["ADA  LTD", 0],
      ["Twin", 0],
      ["Nobody", 0],
    ],
    Amount: [
      ["1.234,5", 0],
      ["1234.5", 1],
      ["007", 1],
      ["-3", 0],
      ["12,", 0],
      ["x", 0],
    ],
    Closing_Date: [
      ["2027-03-04", 2],
      ["04.03.2027", 0],
      ["2027-03-04T10:20:00", 2],
      ["soon", 0],
    ],
    Stage: [
      ["Qualification", 0],
      ["qualification", 0],
      ["Never", 0],
    ],
    Next_Step: [
      ["=1+1", 0],
      ['a "b"; c', 0],
      ["line\nline", 0],
      ["4.50", 1],
      ["2027-01-02", 2],
    ],
    Description: [
      ["_x0041_", 0],
      ["'quoted'", 0],
      ["x".repeat(LONG), 0],
      ["1", 1],
    ],
  };
  const headers = Object.keys(COLUMNS);

  function randomFile(random: () => number) {
    const pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)] as T;
    const cells = Array.from({ length: 4 + Math.floor(random() * 14) }, () =>
      headers.map((field) =>
        random() < 0.3 ? ([pick(EMPTY), 0] as const) : pick(COLUMNS[field] ?? []),
      ),
    );
    const rows = cells.map((row) => row.map(([text]) => text));
    // A text file says nothing of its kinds: its numbers and dates are as people write them.
    const typed = random() < 0.6 && !rows.flat().some((text) => text.length >= LONG);
    return typed
      ? xlsx(
          headers,
          rows,
          cells.map((row) => row.map(([, kind]) => kind)),
        )
      : csv(headers, rows);
  }

  const DEFAULTS: Record<string, string> = {
    Deal_Name: "Unnamed",
    Account_Name: "Ada Ltd",
    Closing_Date: "05.06.2028",
    Stage: "Qualification",
  };
  const settingsOf = (given: readonly string[], more: Partial<ImportSettings>) => ({
    mapping: headers.map((field, column) => ({ field, column })),
    defaults: given.map((field) => ({ field, value: DEFAULTS[field] ?? "" })),
    ...more,
  });

  async function people(limits: typeof WHOLE): Promise<Organization> {
    const made = organization(limits);
    for (const Account_Name of ["Ada Ltd", "Twin", "Twin"])
      await made.records.create("Accounts", { Account_Name });
    return made;
  }
  const deals = async ({ all }: Organization) =>
    (await all("Deals"))
      .map(({ fields }) =>
        JSON.stringify(
          headers.map((name) => (name === "Account_Name" ? !!fields[name] : fields[name])),
        ),
      )
      .sort();

  it("give the same records at once, in parts, after a crash and from the refused rows", async () => {
    let refusedSome = 0;
    for (let seed = 1; seed <= 25; seed++) {
      const random = mulberry32(seed);
      const file = randomFile(random);
      const matchField = random() < 0.5 ? null : "Deal_Name";
      const given = headers.filter((field) => field in DEFAULTS && random() < 0.7);
      const settings = settingsOf(given, { matchField });
      const result = async (limits: typeof WHOLE, failAt?: number) => {
        const made = await people(limits);
        const {
          id,
          createdAt: _a,
          createdBy: _b,
          ...job
        } = await made.run(...(["Deals", file, settings, failAt] as const));
        const refused = job.refusedKept ? await made.server().refusedRows(made.ctx, id) : null;
        return { job, refused, deals: await deals(made) };
      };
      const whole = await result(WHOLE);
      expect(await result(PARTS), `seed ${seed}, in parts`).toEqual(whole);
      expect(await result(PARTS, 2), `seed ${seed}, after a crash`).toEqual(whole);

      // The rows without a required value are taken once there is a default for it.
      const every = Object.keys(DEFAULTS);
      const atOnce = await people(WHOLE);
      await atOnce.run("Deals", file, settingsOf(every, { matchField: null }));
      const inTwo = await people(WHOLE);
      const job = await inTwo.run("Deals", file, settingsOf(given, { matchField: null }));
      if (job.refusedKept) {
        refusedSome++;
        const left = await inTwo.refused(job);
        const again = settingsOf(every, { matchField: null });
        await inTwo.run("Deals", left, again);
      }
      expect(await deals(inTwo), `seed ${seed}, from the refused rows`).toEqual(
        await deals(atOnce),
      );
    }
    expect(refusedSome).toBeGreaterThan(10);
  }, 120_000);
});
