import { describe, expect, it } from "vitest";
import { buildAccessSnapshot, type ProfilePermissions, standardPermissions } from "../../access";
import { ConflictError, ForbiddenError, ValidationError } from "../../errors";
import type { OrgContext } from "../../tenancy/types";
import { type AbmInput, STANDARD_POINTS, wonRate } from "../abm";
import type { RecordData, RecordInput } from "../contract";
import { STANDARD_LABELS, standardRanges } from "../segmentation";
import type { MailTouch } from "./abm";
import { AbmService } from "./abm-service";
import { createFixtureRecordService } from "./index";
import { loadedStore } from "./open-store";

let next = 0;
const context = (): OrgContext => ({
  orgId: `abm-org-${++next}`,
  orgSlug: "abm",
  orgName: "Abm",
  userId: "user-1",
  role: "admin",
});
const industry = (value: string) => ({
  rows: [{ field: "Industry", comparator: "equal" as const, value: [value] }],
  pattern: "1",
});
const input = (patch: Partial<AbmInput> = {}): AbmInput => ({
  mapping: {
    accounts: { module: "Accounts", industry: "Industry", location: "Billing_Country" },
    contacts: { module: "Contacts", link: "Account_Name" },
    deals: { module: "Deals", link: "Account_Name", date: "Closing_Date", amount: "Amount" },
    products: { module: "Products", link: null },
  },
  entry: { mode: "all", criteria: null },
  rfm: {
    maxScore: 5,
    method: "automatic",
    bounds: { recency: [], frequency: [], monetary: [] },
    labels: STANDARD_LABELS.map((id) => ({ id, name: id, ...standardRanges(id, 5) })),
  },
  firmographics: {
    labels: [
      { id: "tech", name: "Technology", criteria: industry("Technology") },
      { id: "bank", name: "Consulting", criteria: industry("Consulting") },
    ],
  },
  engagement: {
    days: 90,
    points: { ...STANDARD_POINTS },
    labels: [80, 60, 40, 20, 0].map((from) => ({
      id: `from-${from}`,
      name: `Level ${from}`,
      from,
    })),
  },
  ...patch,
});
const labels = (patch: Partial<Record<"rfm" | "firmographics" | "engagement", string[]>>) => ({
  ...{ rfm: [], firmographics: [], engagement: [] },
  ...patch,
});

async function setup(mails: readonly MailTouch[] = [], top?: number) {
  const ctx = context();
  let time = new Date("2026-06-15T09:00:00Z");
  const records = createFixtureRecordService(ctx, {
    system: true,
    listMemberIds: async () => ["user-1", "user-2"],
  });
  const service = new AbmService(ctx, {
    now: () => time,
    mails: async () => mails,
    ...(top ? { top } : {}),
  });
  await service.settings();
  const store = loadedStore(ctx.orgId);
  if (!store) throw new Error("Store missing");
  store.modules = new Map(
    [...store.modules].map(([name, module]) => [name, { ...module, records: new Map() }]),
  );
  const account = (name: string, fields: RecordInput = {}) =>
    records.create("Accounts", { Account_Name: name, ...fields });
  const deal = (
    to: RecordData,
    amount: number,
    stage = "Closed Won",
    day = "2026-06-01",
    fields: RecordInput = {},
  ) =>
    records.create("Deals", {
      Deal_Name: "Order",
      Account_Name: { module: "Accounts", id: to.id },
      Stage: stage,
      Closing_Date: day,
      Amount: amount,
      ...(stage === "Closed Lost" ? { Reason_For_Loss__s: "Competition" } : {}),
      ...fields,
    });
  const settled = async () => {
    for (;;) {
      const settings = await service.settings();
      if (settings?.run?.finishedAt) return settings;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  const save = async (patch: Partial<AbmInput> = {}) => {
    await service.save(input(patch), (await service.settings())?.revision ?? null);
    return settled();
  };
  const read = async ({ id }: RecordData) => {
    const { fields } = await records.get("Accounts", id);
    return [
      fields.ABM_RFM__s,
      fields.ABM_Firmographics__s,
      fields.ABM_Engagement__s,
      fields.ABM_Engagement_Score__s,
    ];
  };
  return {
    ...{ ctx, records, service, store, account, deal, settled, save, read },
    pass: (hours: number) => {
      time = new Date(time.getTime() + hours * 3_600_000);
    },
  };
}
const EMPTY = [null, null, null, null];
const everything = { page: 1, search: "", labels: {} };

describe("techniques", () => {
  it("labels accounts by won deals, by what they are and by what happened with them", async () => {
    const mails: MailTouch[] = [];
    const { records, account, deal, save, read } = await setup(mails);
    const good = await account("Good", { Industry: "Technology" });
    const lost = await account("Only lost", { Industry: "Consulting" });
    const other = await account("Other", { Industry: "Education" });
    await deal(good, 500);
    await deal(lost, 900, "Closed Lost");
    await deal(lost, 900, "Qualification");
    const person = await records.create("Contacts", {
      Last_Name: "Person",
      Account_Name: { module: "Accounts", id: good.id },
    });
    const call = (day: string) =>
      records.create("Calls", {
        Subject: "Call",
        Who_Id: { module: "Contacts", id: person.id },
        What_Id: { module: "Accounts", id: good.id },
        Call_Type: "Inbound",
        Call_Start_Time: `${day}T08:00:00Z`,
        Call_Duration: "05:00",
      });
    await call("2026-06-10");
    // Longer ago than the window.
    await call("2026-01-10");
    mails.push(
      {
        sent: false,
        refs: [
          { module: "Contacts", id: person.id },
          { module: "Accounts", id: good.id },
        ],
      },
      { sent: true, refs: [{ module: "Accounts", id: other.id }] },
    );
    await save();
    // One call and one message, each once although the contact and the account are both named.
    expect(await read(good)).toEqual(["champion", "Technology", "Level 0", 12]);
    expect(await read(lost)).toEqual([null, "Consulting", "Level 0", 0]);
    expect(await read(other)).toEqual([null, null, "Level 0", 1]);
  });

  it("stops the engagement score at 100 and finds the label it reaches", async () => {
    const mails: MailTouch[] = [];
    const { account, save, read } = await setup(mails);
    const busy = await account("Busy");
    const some = await account("Some");
    for (let index = 0; index < 20; index++)
      mails.push({ sent: false, refs: [{ module: "Accounts", id: busy.id }] });
    for (let index = 0; index < 4; index++)
      mails.push({ sent: false, refs: [{ module: "Accounts", id: some.id }] });
    await save({ rfm: null, firmographics: null });
    expect(await read(busy)).toEqual([null, null, "Level 80", 100]);
    expect(await read(some)).toEqual([null, null, "Level 20", 24]);
  });

  it("lets in the accounts with the highest revenue, or those that meet conditions", async () => {
    const { account, deal, save, read, service, records } = await setup([], 2);
    const [a, b, c] = [
      await account("A", { Industry: "Technology" }),
      await account("B", { Industry: "Consulting" }),
      await account("C", { Industry: "Consulting" }),
    ];
    await deal(a, 100);
    await deal(b, 300);
    await deal(c, 200);
    await save({ entry: { mode: "top", criteria: null } });
    expect(await read(a)).toEqual(EMPTY);
    expect((await read(b))[1]).toBe("Consulting");
    expect((await service.overview(records)).figures).toMatchObject({ accounts: 2, revenue: 500 });
    await save({ entry: { mode: "criteria", criteria: industry("Technology") } });
    expect((await read(a))[1]).toBe("Technology");
    expect(await read(b)).toEqual(EMPTY);
  });

  it("refuses a setup that does not fit", async () => {
    const { service } = await setup();
    const refused = async (patch: Partial<AbmInput>, key: string) => {
      const error = await service.save(input(patch), null).catch((reason) => reason);
      expect(error).toBeInstanceOf(ValidationError);
      expect(Object.keys((error as ValidationError).fieldErrors)).toEqual([key]);
    };
    const { mapping, engagement, firmographics } = input();
    await refused({ rfm: null, firmographics: null, engagement: null }, "techniques");
    await refused(
      { mapping: { ...mapping, deals: { ...mapping.deals, amount: "Deal_Name" } } },
      "mapping",
    );
    await refused({ entry: { mode: "criteria", criteria: null } }, "entry");
    await refused(
      { firmographics: { labels: firmographics?.labels.slice(0, 1) ?? [] } },
      "firmographics",
    );
    if (!engagement) throw new Error("Engagement missing");
    await refused(
      { engagement: { ...engagement, labels: engagement.labels.slice(0, 4) } },
      "engagement",
    );
    await refused(
      {
        engagement: {
          ...engagement,
          labels: engagement.labels.map((label) => ({ ...label, from: label.from + 1 })),
        },
      },
      "engagement",
    );
    await refused(
      { engagement: { ...engagement, points: { ...engagement.points, email_sent: 101 } } },
      "engagement",
    );
  });
});

describe("segments", () => {
  it("hold the accounts with the chosen labels and add up their deals", async () => {
    const { records, service, account, deal, save } = await setup();
    const tech = await account("Tech", { Industry: "Technology", Billing_Country: "Germany" });
    const bank = await account("Bank", { Industry: "Consulting" });
    await account("School", { Industry: "Education" });
    const product = await records.create("Products", { Product_Name: "Pump" });
    const won = await deal(tech, 100);
    await deal(tech, 40, "Closed Lost");
    await deal(tech, 70, "Qualification");
    await deal(bank, 300);
    await records.links.add("Deals", won.id, "Products", [product.id]);
    await save();
    const { id } = await service.saveSegment({
      name: "Focus",
      description: "",
      labels: labels({ firmographics: ["tech", "bank"] }),
    });
    const { segments } = await service.overview(records);
    expect(segments[0]?.figures).toEqual({
      ...{ accounts: 2, revenue: 400, pipeline: 70, won: 2, lost: 1, open: 1 },
    });
    expect(wonRate({ won: 2, lost: 1 })).toBeCloseTo(66.67, 1);
    const page = await service.segmentPage(id, records, everything);
    expect(page.members.map(({ name }) => name)).toEqual(["Bank", "Tech"]);
    expect(page.distribution.firmographics.map(({ count }) => count)).toEqual([1, 1]);
    expect(page.distribution.products).toEqual([{ id: product.id, name: "Pump", count: 1 }]);
    expect(page.distribution.locations).toEqual([{ id: "Germany", name: "Germany", count: 1 }]);
    expect(page.trend.deals?.at(-1)).toEqual({ month: "2026-06", won: 2, lost: 1, revenue: 400 });
    expect(page.trend.accounts).toEqual([{ day: "2026-06-15", count: 2 }]);
    const filtered = await service.segmentPage(id, records, {
      ...everything,
      labels: { firmographics: "tech" },
    });
    expect([filtered.found, filtered.figures.accounts]).toEqual([1, 2]);
    // The list, its filters and the page of the record know the segment.
    const query = { field: "ABM_Segments__s", comparator: "contains" as const, value: "Focus" };
    expect(await records.count("Accounts", { viewId: "all-accounts", filters: query })).toBe(2);
    expect(await records.recordAbm("Accounts", tech.id)).toMatchObject({
      labels: { firmographics: "Technology" },
      segments: [{ id, name: "Focus" }],
    });
  });

  it("remember when an account came and went", async () => {
    const { records, service, account, save, settled, pass } = await setup();
    const a = await account("A", { Industry: "Technology" });
    await account("B", { Industry: "Technology" });
    await save();
    const { id } = await service.saveSegment({
      ...{ name: "Tech", description: "" },
      labels: labels({ firmographics: ["tech"] }),
    });
    pass(48);
    await records.update("Accounts", a.id, { Industry: "Consulting" });
    await service.recalculate();
    await settled();
    expect((await service.segmentPage(id, records, everything)).trend.accounts).toEqual([
      { day: "2026-06-15", count: 2 },
      { day: "2026-06-16", count: 2 },
      { day: "2026-06-17", count: 1 },
    ]);
  });

  it("keep the labels they use from being changed, but not from being renamed", async () => {
    const { service, account, save, read } = await setup();
    const tech = await account("Tech", { Industry: "Technology" });
    await save();
    await service.saveSegment({
      ...{ name: "Focus", description: "" },
      labels: labels({ firmographics: ["tech"], engagement: ["from-0"] }),
    });
    await expect(save({ firmographics: null })).rejects.toBeInstanceOf(ValidationError);
    const [first, second] = input().firmographics?.labels ?? [];
    if (!first || !second) throw new Error("Labels missing");
    await expect(
      save({ firmographics: { labels: [{ ...first, criteria: industry("Education") }, second] } }),
    ).rejects.toBeInstanceOf(ValidationError);
    await save({
      firmographics: {
        labels: [
          { ...first, name: "Software" },
          { ...second, criteria: industry("Education") },
        ],
      },
    });
    expect((await read(tech))[1]).toBe("Software");
  });

  it("need a name of their own and a label of a technique in use", async () => {
    const { service, save } = await setup();
    await save({ rfm: null });
    const focus = { name: "Focus", description: "", labels: labels({ firmographics: ["tech"] }) };
    const saved = await service.saveSegment(focus);
    await expect(service.saveSegment({ ...focus, name: "FOCUS" })).rejects.toThrow();
    await expect(
      service.saveSegment({ ...focus, name: "X", labels: labels({ rfm: ["champion"] }) }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      service.saveSegment({ ...focus, name: "X", labels: labels({}) }),
    ).rejects.toBeInstanceOf(ValidationError);
    await service.saveSegment({ ...focus, name: "Other" }, saved);
    await expect(service.saveSegment(focus, saved)).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("runs", () => {
  it("finish after a restart, repeat daily, and write only what changed", async () => {
    const { service, store, account, save, settled, pass, read } = await setup();
    const a = await account("A", { Industry: "Technology" });
    const settings = await save();
    const stored = store.modules.get("Accounts")?.records.get(a.id);
    // As a process leaves it that ended in the middle.
    if (!settings.run) throw new Error("Run missing");
    store.abm = new Map([
      ["settings", { ...settings, run: { ...settings.run, done: 0, finishedAt: null } }],
    ]);
    await service.resume();
    expect((await settled()).run?.done).toBe(1);
    expect(store.modules.get("Accounts")?.records.get(a.id)).toBe(stored);
    pass(23);
    await service.resume();
    expect((await settled()).run?.id).toBe(settings.run.id);
    pass(2);
    await service.resume();
    expect((await settled()).run?.id).not.toBe(settings.run.id);
    await service.switchOff();
    expect(await read(a)).toEqual(EMPTY);
  });
});

describe("rights", () => {
  const member = (
    ctx: OrgContext,
    change: (permissions: ProfilePermissions) => void,
    fieldRows: { module: string; field: string; access: "hidden" }[] = [],
  ) => {
    const permissions = structuredClone(standardPermissions());
    change(permissions);
    const reader: OrgContext = { ...ctx, userId: "user-2", role: "member" };
    const snapshot = buildAccessSnapshot({
      ...{ orgId: ctx.orgId, userId: "user-2", version: 1 },
      profile: { id: "profile", kind: "custom", permissions },
      fieldRows,
      roles: [
        { id: "r", name: "CEO", parentRoleId: null, shareWithPeers: false },
        { id: "s", name: "Staff", parentRoleId: "r", shareWithPeers: false },
      ],
      members: [
        { userId: ctx.userId, roleId: "r", profileId: "a" },
        { userId: reader.userId, roleId: "s", profileId: "profile" },
      ],
      ...{ groupMembers: [], defaults: [], rules: [] },
    });
    const access = async () => snapshot;
    return {
      service: new AbmService(reader, { access, now: () => new Date("2026-06-15T09:00:00Z") }),
      records: createFixtureRecordService(reader, { access }),
    };
  };
  const crud = { view: true, create: false, edit: false, delete: false };

  it("totals hold only the accounts and deals that the reader may open", async () => {
    const { ctx, records, service, account, deal, save } = await setup();
    const mine = await account("Mine", { Industry: "Technology", Owner: "user-2" });
    const theirs = await account("Theirs", { Industry: "Technology" });
    await deal(mine, 10, "Closed Won", "2026-06-01", { Owner: "user-2" });
    await deal(mine, 1000);
    await deal(theirs, 5000);
    await save();
    const { id } = await service.saveSegment({
      ...{ name: "Tech", description: "" },
      labels: labels({ firmographics: ["tech"] }),
    });
    const reader = member(ctx, ({ features }) => {
      features.abm = crud;
    });
    const page = await reader.service.segmentPage(id, reader.records, everything);
    expect(page.members.map(({ name }) => name)).toEqual(["Mine"]);
    expect(page.memberIds).toEqual([mine.id]);
    expect(page.figures).toMatchObject({ accounts: 1, revenue: 10, won: 1 });
    expect(page.trend.accounts).toEqual([{ day: "2026-06-15", count: 1 }]);
    expect((await reader.service.overview(reader.records)).figures.accounts).toBe(1);
    expect((await service.overview(records)).figures).toMatchObject({ accounts: 2, revenue: 6010 });
    const blind = member(
      ctx,
      ({ features }) => {
        features.abm = crud;
      },
      [{ module: "Deals", field: "Amount", access: "hidden" }],
    );
    const { figures, trend } = await blind.service.segmentPage(id, blind.records, everything);
    expect(figures).toMatchObject({ accounts: 1, revenue: null, pipeline: null, won: 1 });
    expect(trend.deals?.at(-1)?.revenue).toBeNull();
  });

  it("opens the page, the segments and the setup with a right each", async () => {
    const { ctx, service, save } = await setup();
    await save();
    const segment = {
      ...{ name: "Tech", description: "" },
      labels: labels({ firmographics: ["tech"] }),
    };
    const { id } = await service.saveSegment(segment);
    const nobody = member(ctx, () => {});
    await expect(nobody.service.overview(nobody.records)).rejects.toBeInstanceOf(ForbiddenError);
    const viewer = member(ctx, ({ features }) => {
      features.abm = crud;
    });
    expect((await viewer.service.overview(viewer.records)).segments).toHaveLength(1);
    await expect(viewer.service.saveSegment(segment)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(viewer.service.removeSegment(id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(viewer.service.recalculate()).rejects.toBeInstanceOf(ForbiddenError);
    const manager = member(ctx, ({ admin }) => {
      admin.manageAbm = true;
    });
    expect(await manager.service.rights()).toEqual({
      ...{ view: true, create: false, edit: false, delete: false, manage: true },
    });
    expect((await manager.service.choices()).accounts[0]?.module).toBe("Accounts");
  });
});

describe("size", () => {
  it("calculates 20,000 accounts while other work goes on", { timeout: 60_000 }, async () => {
    const { service, store, save, records } = await setup();
    const rows: Record<string, Map<string, RecordData>> = {
      ...{ Accounts: new Map(), Deals: new Map(), Contacts: new Map(), Calls: new Map() },
    };
    const add = (name: string, id: string, fields: RecordData["fields"]) =>
      rows[name]?.set(id, { id, fields });
    for (let index = 0; index < 20_000; index++) {
      const id = String(600_000_000_000_000_000n + BigInt(index));
      const to = { module: "Accounts", id };
      const owner = { id: "user-1" };
      add("Accounts", id, {
        ...{ Account_Name: `A${index}`, Owner: owner },
        Industry: index % 2 ? "Technology" : "Consulting",
      });
      add("Contacts", `8${id}`, { Last_Name: `C${index}`, Owner: owner, Account_Name: to });
      for (const part of ["7", "71"])
        add("Deals", `${part}${id}`, {
          ...{ Deal_Name: "D", Owner: owner, Account_Name: to, Amount: index },
          Closing_Date: `2026-0${1 + (index % 6)}-1${index % 10}`,
          Stage: part === "7" ? "Closed Won" : "Qualification",
        });
      for (const part of ["9", "91"])
        add("Calls", `${part}${id}`, {
          ...{ Subject: "S", Owner: owner, Call_Type: "Inbound" },
          Who_Id: { module: "Contacts", id: `8${id}` },
          Call_Start_Time: "2026-06-01T08:00:00Z",
        });
    }
    store.modules = new Map(
      [...store.modules].map(([name, module]) => [
        name,
        rows[name] ? { ...module, records: rows[name] } : module,
      ]),
    );
    let longest = 0;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 1);
    let from = performance.now();
    const settings = await save();
    const calculated = performance.now() - from;
    const pause = longest;
    longest = 0;
    expect(settings.run).toMatchObject({ done: 20_000, total: 20_000 });
    const { id } = await service.saveSegment({
      ...{ name: "Tech", description: "" },
      labels: labels({ firmographics: ["tech"] }),
    });
    from = performance.now();
    const page = await service.segmentPage(id, records, everything);
    const opened = performance.now() - from;
    clearInterval(timer);
    expect(page.figures).toMatchObject({ accounts: 10_000, won: 10_000 });
    expect(page.memberIds).toHaveLength(500);
    console.info(
      `calculated in ${Math.round(calculated)} ms, longest pause ${Math.round(pause)} ms; segment page ${Math.round(opened)} ms, longest pause ${Math.round(longest)} ms`,
    );
    expect(pause).toBeLessThan(1_500);
    expect(longest).toBeLessThan(1_500);
  });
});
