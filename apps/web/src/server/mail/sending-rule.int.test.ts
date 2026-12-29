import { type OrgContext, withOrg } from "@crm/core";
import { cloneProfile, listProfiles, updateProfile } from "@crm/core/access";
import type { MailSendRequest, MailSendResult } from "@crm/core/mail/outbox";
import { addAccessTestMember, createTestOrganization } from "@crm/core/testing";
import { sql } from "@crm/db";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as compose } from "@/app/crm/v2.2/mail/messages/route";
import { getAutomation, getAutomationRules } from "@/lib/automation";
import { getRecordService } from "@/lib/records";
import { runAppJobs } from "@/server/automation/testing";
import { getDraftStore } from "./drafts";
import { changeMailSending, mailSendingNow, mailSendingSettings } from "./sending";
import { mailState } from "./state";
import { organizationSender, storeRecords } from "./stored-records-testing";

/**
 * The rule of the setting, tried in random orders on the real database: nothing leaves that was
 * asked for, or came due, before the present permission or without the right; what was asked for
 * with both leaves exactly once or ends with a reason. A draft in one state leaves at most once from
 * however many windows, and from the sender its window shows. `World` keeps the rule by itself, by the
 * order in which things happened, and never asks the code for it.
 */
const SEEDS = (process.env.SENDING_SEEDS ?? "1,2,3,4,5,6").split(",").map(Number);
const STEPS = 36;

const { provider } = vi.hoisted(() => ({
  provider: {
    send: (_: MailSendRequest): Promise<MailSendResult> => Promise.reject(new Error("no world")),
  },
}));
vi.mock("@/server/mail/provider", async () => ({
  mailProvider: {
    recipientGuard: (await import("@/server/mail/sending")).recipientGuard,
    sender: { send: (request: MailSendRequest) => provider.send(request) },
  },
}));

const origin = new URL(process.env.APP_URL ?? "http://127.0.0.1:3000").origin;
const RealDate = Date;
/** The clock of the application; the database keeps its own. */
let ahead = 0;
class ShiftedDate extends RealDate {
  constructor(...parts: unknown[]) {
    super(...((parts.length ? parts : [RealDate.now() + ahead]) as [number]));
  }
  static override now() {
    return RealDate.now() + ahead;
  }
  static override [Symbol.hasInstance](value: unknown) {
    return Object.prototype.toString.call(value) === "[object Date]";
  }
}

let release = async () => {};
beforeAll(async () => {
  release = await storeRecords();
});
afterAll(() => release());
afterEach(() => {
  ahead = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The same numbers for the same seed. */
const randomOf = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};

type Setting = { mode: "closed" | "open" } | { mode: "test"; testAddress: string };
interface Asked {
  to: string;
  /** The step it was asked for or came due in; undefined while a rule waits for its time. */
  at?: number;
  /** A message a person wrote, and whether the server took it. */
  taken?: boolean;
  /** What the provider answered, in order. */
  calls: ("accepted" | "retryable" | "lost")[];
}

/** What happened so far, and what may leave because of it. */
class World {
  step = 0;
  readonly asked = new Map<string, Asked>();
  readonly story: string[] = [];
  readonly wrong: string[] = [];
  private readonly allowedSince = new Map<string, number>();
  private rightSince: number | null = 0;

  constructor(private readonly addresses: readonly string[]) {}

  next(what: string) {
    this.step++;
    this.story.push(`${this.step} ${what}`);
  }
  choose(setting: Setting) {
    for (const address of this.addresses) {
      const isAllowed =
        setting.mode === "open" || (setting.mode === "test" && setting.testAddress === address);
      if (!isAllowed) this.allowedSince.delete(address);
      else if (!this.allowedSince.has(address)) this.allowedSince.set(address, this.step);
    }
  }
  right(has: boolean) {
    if (!has) this.rightSince = null;
    else this.rightSince ??= this.step;
  }
  /** Whether it was allowed when it was asked for and without a break ever since. */
  isAllowed({ to, at }: Asked): boolean {
    const since = this.allowedSince.get(to);
    return at !== undefined && since !== undefined && since <= at;
  }
  get hasRight() {
    return this.rightSince !== null;
  }
  /** Nothing ever stood in its way. */
  isClear(asked: Asked): boolean {
    return this.isAllowed(asked) && this.rightSince !== null && this.rightSince <= (asked.at ?? 0);
  }
  called(id: string): Asked {
    const asked = this.asked.get(id);
    if (!asked) {
      this.wrong.push(`${this.step}: nobody asked for ${id}`);
      throw new Error(`Nobody asked for ${id}.`);
    }
    if (!this.isAllowed(asked)) this.wrong.push(`${this.step}: ${id} left without permission`);
    if (!this.hasRight) this.wrong.push(`${this.step}: ${id} left without the right`);
    if (asked.calls.some((answer) => answer !== "retryable"))
      this.wrong.push(`${this.step}: ${id} left twice`);
    return asked;
  }
}

async function connect({ orgId, userId }: OrgContext) {
  await mailState.repository.createMailbox({
    ...{ organizationId: orgId, id: `box-${userId}`, ownerUserId: userId, provider: "google" },
    ...{ status: "connected", address: FIRST, credentialRef: "credential" },
    ...{ lastSyncAt: null, lastError: null },
  });
}
/** A draft leaves once from each sender that was chosen for it; other mail has one sender. */
const nameOf = (subject: string, from: unknown) =>
  subject.startsWith("d") ? `${subject} from ${from}` : subject;
const FIRST = "sender@example.test";
const SECOND = "office@example.test";

/** What one window shows of a draft: its words by their number, and its sender. */
type Shown = { version: number; sender: string; chosen: boolean };
type Draft = { id: string; name: string; to: string; isStored: boolean; windows: Shown[] };

const rowsOf = async (ctx: OrgContext, query: ReturnType<typeof sql>) =>
  (await withOrg(ctx, (tx) => tx.execute(query))).rows as Record<string, unknown>[];

async function play(seed: number) {
  const random = randomOf(seed);
  const pick = <T>(from: readonly T[]) => from[Math.floor(random() * from.length)] as T;
  const { ctx } = await createTestOrganization();
  const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
  const profile = await cloneProfile(ctx, {
    ...{ sourceProfileId: standard?.id ?? "", name: "Writers" },
  });
  const allow = async (has: boolean) => {
    const email = { ...profile.permissions.email, send: has ? ["Leads"] : ["Contacts"] };
    await updateProfile(ctx, {
      profileId: profile.id,
      permissions: { ...profile.permissions, email } as typeof profile.permissions,
    });
  };
  await allow(true);
  const writer = await addAccessTestMember(ctx, { profile: profile.id });
  await connect(writer.ctx);
  const senders: Record<string, string> = {
    [FIRST]: `box-${writer.ctx.userId}`,
    [SECOND]: await organizationSender(writer.ctx, SECOND),
  };
  const own = writer.user.email.toLowerCase();
  const customers = ["a@example.test", "b@example.test", "c@example.test"];
  const world = new World([...customers, own]);
  const recipients = [{ kind: "user" as const, id: writer.ctx.userId }];
  const mail = (when: string) => [
    { ...{ kind: "email" as const, subject: `\${Last_Name}-${when}`, body: "Text" }, recipients },
  ];
  await getAutomationRules().saveWorkflow(ctx, {
    ...{ module: "Leads", name: "Mail", description: "", active: true },
    trigger: { kind: "record", on: "create", repeat: true },
    branches: [
      {
        ...{ criteria: null, actions: mail("now") },
        scheduled: [
          {
            ...{ id: crypto.randomUUID(), amount: 90, unit: "minutes", from: "trigger" },
            ...{ direction: "after", actions: mail("later") },
          },
        ],
      },
    ],
  });
  const about = (await getRecordService(writer.ctx).create("Leads", {
    ...{ Last_Name: "about", Company: "Example" },
  })) as { id: string };
  await getAutomation().idle();
  // Nobody has chosen a setting yet: a click counts from before all of them.
  const [settings] = await rowsOf(
    ctx,
    sql`SELECT count(*)::int AS count FROM mail_sender_settings WHERE organization_id = ${ctx.orgId}`,
  );
  expect(settings?.count).toBe(0);
  // Before anything was open, so neither of its messages may ever leave.
  world.asked.set("about-now", { to: own, at: 0, calls: [] });
  world.asked.set("about-later", { to: own, calls: [] });

  const set = async (setting: Setting) => {
    const { revision } = await mailSendingSettings(ctx);
    await changeMailSending(ctx, { action: "sending", ...setting, revision });
    world.choose(setting);
  };
  const setting = (): Setting => {
    const mode = pick(["closed", "open", "open", "test"] as const);
    return mode === "test"
      ? { mode, testAddress: pick([...customers.slice(0, 2), own]) }
      : { mode };
  };
  const request = async (id: string, to: string, more: object) => {
    const headers = new Headers(writer.headers);
    headers.set("X-CRM-ORG", ctx.orgSlug);
    headers.set("Origin", origin);
    const response = await compose(
      new Request(`${origin}/api`, {
        ...{ method: "POST", headers },
        body: JSON.stringify({
          ...{ idempotencyKey: id, to: [{ address: to }], subject: id, body: "Text" },
          ...{ record: { module: "Leads", id: about.id }, ...more },
        }),
      }),
      {},
    );
    return response.status;
  };
  const permission = async () => (await mailSendingNow(ctx.orgId)).since;
  /** Drafts whose answers never come, so every window of them stays open. */
  const lost: Draft[] = [];
  /** The sender that a window shows when nothing else was seen or chosen. */
  let usual = FIRST;
  /** Clicks whose request is still on its way. */
  const clicks: { id: string; to: string; at: number; permission: string }[] = [];
  let made = 0;
  const arrive = async (id: string, to: string, at: number, more: object = {}) => {
    const asked: Asked = { to, at, calls: [] };
    world.asked.set(id, asked);
    // An earlier answer may have got lost: the same request comes again.
    let status = await request(id, to, more);
    if (random() < 0.2) status = Math.max(status, await request(id, to, more));
    asked.taken = status === 200;
    const mayBe = world.isAllowed(asked) && world.hasRight;
    if (asked.taken !== mayBe) world.wrong.push(`${world.step}: ${id} was answered ${status}`);
  };
  const contentOf = ({ name, to }: Draft, { version, sender, chosen }: Shown) => ({
    ...{ to, subject: `${name}.${version}`, bodyHtml: "<p>Text</p>" },
    sender: { id: senders[sender] ?? "", chosen },
  });
  /** Stores what the window shows, unless the connection is gone. */
  const store = async (draft: Draft, window: Shown) => {
    if (random() < 0.3) return;
    await getDraftStore(writer.ctx).save(draft.id, contentOf(draft, window));
    draft.isStored = true;
  };
  /** Presses Send in a window, or at the same moment in another one that shows the same. */
  const press = async (draft: Draft, window: Shown) => {
    const { sender, chosen } = window;
    const { subject, bodyHtml } = contentOf(draft, window);
    const id = nameOf(subject, sender);
    world.next(`${id}${chosen ? " (chosen)" : ""} to ${draft.to}, sent from a draft`);
    await store(draft, window);
    const more = async () => ({
      ...{ idempotencyKey: crypto.randomUUID(), subject, bodyHtml, mailboxId: senders[sender] },
      ...{ draft: { id: draft.id, senderChosen: chosen }, permission: await permission() },
    });
    const over = new Map<string, boolean>();
    for (const row of await rowsOf(
      ctx,
      sql`SELECT m.from_list->0->>'address' AS sender, o.status IN ('failed', 'cancelled')
          AND o.last_error IS DISTINCT FROM 'delivery_unknown' AS over
        FROM mail_outbox o JOIN mail_messages m
          ON (m.organization_id, m.id) = (o.organization_id, o.message_id)
        WHERE o.organization_id = ${ctx.orgId} AND m.subject = ${subject} ORDER BY o.created_at`,
    ))
      over.set(String(row.sender), row.over === true);
    const isTaken = Object.keys(senders).some(
      (from) =>
        (!chosen || from === sender) &&
        world.asked.get(nameOf(subject, from))?.taken &&
        !over.get(from),
    );
    const before = world.asked.get(id);
    // One that is on its way stays the one it is; one that ended is asked for now.
    if (!isTaken) world.asked.set(id, { to: draft.to, at: world.step, calls: before?.calls ?? [] });
    const answers = await Promise.all(
      Array.from({ length: random() < 0.4 ? 2 : 1 }, async () =>
        request(id, draft.to, await more()),
      ),
    );
    if (isTaken) return;
    const asked = world.asked.get(id) as Asked;
    asked.taken = answers.includes(200);
    const mayBe = world.isAllowed(asked) && world.hasRight;
    if (answers.some((status) => (status === 200) !== mayBe))
      world.wrong.push(`${world.step}: ${id} was answered ${answers}`);
    if (!asked.taken && before?.taken) world.asked.set(id, before);
  };
  const engine = getAutomation() as unknown as {
    runAll(): Promise<void>;
    afterWrite(): Promise<void>;
  };
  let isDeaf = false;
  let days = 0;
  /** Nothing goes wrong any more. */
  let isCalm = false;

  provider.send = async ({ message }) => {
    const asked = world.called(nameOf(message.subject, message.from[0]?.address));
    const chance = isCalm ? 0.5 : random();
    // Something changes while the provider has the message.
    if (chance < 0.15) {
      const next = setting();
      world.next(`${JSON.stringify(next)} while ${message.subject} is handed over`);
      await set(next);
    }
    if (chance > 0.95) {
      asked.calls.push("lost");
      throw new Error("The connection broke.");
    }
    if (chance > 0.75) {
      asked.calls.push("retryable");
      return { status: "rejected", reason: "retryable", retryable: true };
    }
    asked.calls.push("accepted");
    return { status: "accepted", providerMessageId: crypto.randomUUID() };
  };

  const steps: Record<string, () => Promise<void>> = {
    async setting() {
      const next = setting();
      world.next(JSON.stringify(next));
      await set(next);
    },
    async right() {
      const has = random() < 0.65;
      world.next(`right ${has}`);
      await allow(has);
      world.right(has);
    },
    async clock() {
      ahead = pick([-300_000, 0, 300_000]);
      world.next(`clock ${ahead}`);
    },
    async write() {
      const id = `m${++made}`;
      const to = pick(customers);
      world.next(`${id} to ${to}`);
      await arrive(id, to, world.step, { permission: await permission() });
    },
    /** A person sends a draft from one of its windows and the answer gets lost. */
    async draft() {
      const shown = { version: 0, sender: usual, chosen: false };
      const draft = {
        ...{ id: crypto.randomUUID(), name: `d${++made}`, to: pick(customers), isStored: false },
        // Another window may have been opened while another sender was the usual one.
        windows:
          random() < 0.3
            ? [shown]
            : [shown, { ...shown, sender: usual === FIRST ? SECOND : FIRST }],
      };
      lost.push(draft);
      await press(draft, shown);
    },
    /** They send it again, from whichever window. */
    async again() {
      if (!lost.length) return;
      const draft = pick(lost);
      await press(draft, pick(draft.windows));
    },
    /** The draft is opened once more, as it was stored last. */
    async open() {
      const stored = lost.filter(({ isStored }) => isStored);
      if (!stored.length) return;
      const draft = pick(stored);
      const { subject, sender } = await getDraftStore(writer.ctx).get(draft.id);
      const seen = Object.keys(senders).find((from) => senders[from] === sender?.id);
      const window = {
        version: Number(subject.split(".")[1]),
        ...{ sender: seen ?? usual, chosen: sender?.chosen ?? false },
      };
      world.next(`${subject} opened, from ${window.sender}`);
      draft.windows.push(window);
    },
    /** A person changes the words, perhaps back to earlier ones, or the sender. */
    async change() {
      if (!lost.length) return;
      const draft = pick(lost);
      const window = pick(draft.windows);
      if (random() < 0.5) window.version = Math.max(0, window.version + pick([1, 1, -1]));
      else {
        window.sender = window.sender === FIRST ? SECOND : FIRST;
        window.chosen = true;
      }
      world.next(`${draft.name} changed: ${JSON.stringify(window)}`);
      await store(draft, window);
    },
    async usual() {
      usual = usual === FIRST ? SECOND : FIRST;
      world.next(`the usual sender is ${usual}`);
    },
    async plan() {
      const id = `p${++made}`;
      const to = pick(customers);
      world.next(`${id} to ${to}, planned`);
      const scheduledAt = new Date(Date.now() + 3_600_000).toISOString();
      await arrive(id, to, world.step, { scheduledAt, permission: await permission() });
    },
    async click() {
      const click = { id: `c${++made}`, to: pick(customers), permission: await permission() };
      world.next(`${click.id} clicked`);
      clicks.push({ ...click, at: world.step });
    },
    async arrive() {
      const click = clicks.shift();
      if (!click) return;
      world.next(`${click.id} to ${click.to} arrives`);
      await arrive(click.id, click.to, click.at, { permission: click.permission });
    },
    async record() {
      const name = `r${++made}`;
      const chance = random();
      const fails = chance < 0.4 ? "runAll" : chance < 0.6 && !isDeaf ? "afterWrite" : null;
      world.next(`${name} stored${fails ? `, ${fails} stops` : ""}`);
      if (fails === "runAll") vi.spyOn(engine, fails).mockResolvedValueOnce();
      if (fails === "afterWrite") {
        isDeaf = true;
        vi.spyOn(engine, fails).mockRejectedValueOnce(new Error("stopped"));
      }
      world.asked.set(`${name}-now`, { to: own, at: world.step, calls: [] });
      world.asked.set(`${name}-later`, { to: own, calls: [] });
      await getRecordService(writer.ctx).create("Leads", { Last_Name: name, Company: "Example" });
      await getAutomation().idle();
    },
    async recover() {
      world.next("the runs a stopped server left");
      await recoverRuns();
    },
    /** What waits for a time comes due. */
    async due() {
      world.next("due");
      await comeDue();
      // A day later each time: another attempt waits by the clock of the worker before.
      await runAppJobs(ctx, { ahead: ++days * 24 * 3_600_000 });
    },
    async work() {
      world.next("work");
      await Promise.all([runAppJobs(ctx), runAppJobs(ctx)]);
    },
    /** A worker dies after it took a message and before it sent it. */
    async crash() {
      const [row] = await rowsOf(
        ctx,
        sql`UPDATE mail_outbox SET status = 'sending', attempts = attempts + 1
          WHERE (organization_id, id) IN (SELECT organization_id, id FROM mail_outbox
            WHERE organization_id = ${ctx.orgId} AND status = 'queued' AND scheduled_at IS NULL
            LIMIT 1) RETURNING id`,
      );
      world.next(`crash with ${row?.id}`);
      if (row) crashed.add(String(row.id));
    },
  };
  /** Whether it had left is not known, so nobody sends it again. */
  const crashed = new Set<string>();
  const recoverRuns = async () => {
    for (const { id } of await rowsOf(
      ctx,
      sql`SELECT id FROM automation_runs WHERE organization_id = ${ctx.orgId}
        AND status = 'pending' ORDER BY created_at`,
    ))
      await getAutomation().runScheduled(ctx.orgId, String(id));
  };
  const comeDue = async () => {
    await rowsOf(
      ctx,
      sql`UPDATE mail_outbox SET scheduled_at = NULL, next_attempt_at = NULL
        WHERE organization_id = ${ctx.orgId}`,
    );
    const due = await rowsOf(
      ctx,
      sql`WITH due AS (UPDATE automation_runs
          SET due_at = date_trunc('milliseconds', clock_timestamp()) + interval '1 millisecond'
          WHERE organization_id = ${ctx.orgId} AND status = 'scheduled'
          RETURNING id, record_label, floor(extract(epoch FROM due_at) * 1000)::bigint::text AS ms)
        UPDATE jobs SET run_at = now(), payload = payload || jsonb_build_object('dueRef', due.ms)
        FROM due WHERE organization_id = ${ctx.orgId} AND payload->>'runId' = due.id::text
        RETURNING due.record_label AS label`,
    );
    for (const { label } of due) {
      const asked = world.asked.get(`${label}-later`);
      if (!asked) throw new Error(`Nobody knows ${label}.`);
      asked.at = world.step;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  };

  const names = Object.keys(steps);
  // The changes and the work come more often than the rest.
  const bag = [
    ...names,
    "setting",
    "work",
    "write",
    "record",
    "draft",
    "again",
    "again",
    "again",
    "change",
  ];
  for (let at = 0; at < STEPS; at++) await steps[pick(bag)]?.();

  // Every server works again, and everything has its time.
  ahead = 0;
  isCalm = true;
  while (clicks.length) await steps.arrive?.();
  if (isDeaf)
    await vi.waitFor(
      async () => {
        const [row] = await rowsOf(
          ctx,
          sql`SELECT count(DISTINCT record_id)::int AS runs FROM automation_runs
            WHERE organization_id = ${ctx.orgId}`,
        );
        const records = [...world.asked.keys()].filter((id) => id.endsWith("-now"));
        expect(row?.runs).toBe(records.length);
      },
      { timeout: 30_000, interval: 250 },
    );
  await getAutomation().idle();
  for (let round = 0; round < 6; round++) {
    await recoverRuns();
    await steps.due?.();
  }

  const stored = new Map(
    (
      await rowsOf(
        ctx,
        sql`SELECT o.id, m.subject, m.from_list->0->>'address' AS sender, o.status, o.last_error
          FROM mail_outbox o
          JOIN mail_messages m ON (m.organization_id, m.id) = (o.organization_id, o.message_id)
          WHERE o.organization_id = ${ctx.orgId} ORDER BY o.created_at`,
      )
    ).map((row) => [nameOf(String(row.subject), row.sender), row]),
  );
  const runs = new Map(
    (
      await rowsOf(
        ctx,
        sql`SELECT record_label, due_at IS NULL AS now, status, reason,
            actions->0->>'reason' AS action FROM automation_runs
          WHERE organization_id = ${ctx.orgId}`,
      )
    ).map((row) => [`${row.record_label}-${row.now ? "now" : "later"}`, row]),
  );
  for (const [id, asked] of world.asked) {
    const row = stored.get(id);
    const run = runs.get(id);
    const left = asked.calls.filter((answer) => answer !== "retryable").length;
    const wrong = (what: string) =>
      world.wrong.push(`${id} ${what}: ${JSON.stringify({ asked, row, run })}`);
    if (asked.taken === false) {
      if (row) wrong("was refused and stored");
      continue;
    }
    if (left === 1) continue;
    if (row && crashed.has(String(row.id))) {
      if (row.last_error !== "delivery_unknown") wrong("was lost without a word");
      continue;
    }
    if (world.isClear(asked)) wrong("never left");
    else if (row ? row.status !== "failed" || !row.last_error : !(run?.reason ?? run?.action))
      wrong("ended without a reason");
  }
  const accepted = [...world.asked.values()].flatMap(({ calls }) => calls);
  return { wrong: world.wrong, story: world.story, accepted: accepted.length };
}

describe("the rule of sending", () => {
  it.each(SEEDS)(
    "holds in the random order %i",
    async (seed) => {
      vi.stubEnv("MAIL_TEST_RECIPIENT", "");
      vi.stubEnv("GMAIL_TEST_ORIGIN", "http://127.0.0.1:8810");
      vi.stubGlobal("Date", ShiftedDate);
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { wrong, story } = await play(seed);
      expect(wrong, story.join("\n")).toEqual([]);
    },
    120_000,
  );
});
