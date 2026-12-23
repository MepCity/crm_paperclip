import { cloneProfile, listProfiles, putFieldPermissions } from "@crm/core/access";
import type { AppError } from "@crm/core/errors";
import { createQuery, listQueries, QUERY_LIMITS, type QueryParams } from "@crm/core/queries";
import { addAccessTestMember, addTestMember, createTestOrganization } from "@crm/core/testing";
import { beforeAll, expect, it } from "vitest";
import { getFunctions } from "@/lib/functions";
import { getRecordService } from "@/lib/records";
import { answerQuery, validateQuery } from "./queries";

type Ctx = Awaited<ReturnType<typeof createTestOrganization>>["ctx"];
let ctx: Ctx;
let member: Ctx;
const ids: Record<string, string> = {};
const problem = (work: Promise<unknown>) =>
  work.then(
    () => "allowed",
    (error: AppError) => `${error.messageKey ?? error.code}: ${error.message}`,
  );
const rows = async (text: string, params: QueryParams = {}, who = ctx) =>
  (await answerQuery(who, text, params)).rows;

beforeAll(async () => {
  ({ ctx } = await createTestOrganization());
  ({ ctx: member } = await addTestMember(ctx, "member"));
  const records = getRecordService(ctx);
  const make = async (key: string, module: string, fields: Record<string, unknown>) => {
    ids[key] = (await records.create(module, fields as never)).id;
  };
  await make("acme", "Accounts", { Account_Name: "Query Acme", Industry: "Data/Telecom OEM" });
  await make("beta", "Accounts", { Account_Name: "Query Beta" });
  const link = (key: string) => ({ module: "Accounts", id: ids[key] });
  for (const [key, City, account, Date_of_Birth] of [
    ["ada", "İZMİR", "acme", "1990-05-01"],
    ["bora", "izmir", "beta", "1980-01-31"],
    ["can", "Ankara", "acme", null],
    ["didem", null, null, "2001-12-31"],
  ] as const)
    await make(key, "Contacts", {
      Last_Name: `Q-${key}`,
      Mailing_City: City,
      Date_of_Birth,
      ...(account ? { Account_Name: link(account) } : {}),
    });
});

const OURS = "Last_Name like 'Q-%'";

it("answers conditions, order and paging like the lists of the application", async () => {
  const names = async (where: string, params?: QueryParams) =>
    (await rows(`select Last_Name from Contacts where ${OURS} and (${where})`, params)).map(
      ([name]) => String(name).slice(2),
    );
  expect(await names("Mailing_City = 'Izmir'")).toEqual(["ada", "bora"]);
  expect(await names("Mailing_City != 'ankara'")).toEqual(["ada", "bora", "didem"]);
  expect(await names("Mailing_City is null")).toEqual(["didem"]);
  expect(await names("Mailing_City in ('Ankara', {{city}})", { city: "İzmir" })).toHaveLength(3);
  expect(await names("Mailing_City in ({{cities}})", { cities: ["Ankara", "Bursa"] })).toEqual([
    "can",
  ]);
  expect(
    await names("Date_of_Birth between '1980-01-31' and {{to}}", { to: "1990-05-01" }),
  ).toEqual(["ada", "bora"]);
  expect(await names("Date_of_Birth > '1990-05-01'")).toEqual(["didem"]);
  expect(await names(`id = '${ids.can}' or Last_Name like '%ra'`)).toEqual(["bora", "can"]);
  expect(
    await rows(
      `select Last_Name from Contacts where ${OURS} order by Date_of_Birth desc limit 1, 2`,
    ),
  ).toEqual([["Q-ada"], ["Q-bora"]]);
  // Without a value the empty ones come last in both directions.
  expect(
    await rows(`select Last_Name from Contacts where ${OURS} order by Date_of_Birth limit 3, 1`),
  ).toEqual([["Q-can"]]);
  const page = await answerQuery(ctx, `select id from Contacts where ${OURS} limit 3`, {});
  expect(page).toMatchObject({ more: true, columns: [{ key: "id" }] });
});

it("treats what people type as a value, never as a part of the query", async () => {
  const text = `select id from Contacts where Last_Name = {{name}}`;
  for (const name of ["x' or id is not null", "%", "Q-ada'; drop table contacts; --"])
    expect(await rows(text, { name })).toEqual([]);
  expect(await rows("select id from Contacts where Last_Name like '%{{p}}%'", { p: "%" })).toEqual(
    [],
  );
});

it("follows lookups and adds up", async () => {
  expect(
    await rows(
      `select Last_Name, Account_Name.Industry as Sector, Account_Name from Contacts
       where ${OURS} and Account_Name.Account_Name = 'query acme' order by Last_Name desc`,
    ),
  ).toEqual([
    ["Q-can", "Data/Telecom OEM", expect.objectContaining({ id: ids.acme, name: "Query Acme" })],
    ["Q-ada", "Data/Telecom OEM", expect.objectContaining({ id: ids.acme })],
  ]);
  expect(
    await rows(
      `select Account_Name.Industry, COUNT(id), MIN(Date_of_Birth) as Oldest from Contacts
       where ${OURS} group by Account_Name.Industry order by COUNT(id) desc, Oldest`,
    ),
  ).toEqual([
    [null, 2, "1980-01-31"],
    ["Data/Telecom OEM", 2, "1990-05-01"],
  ]);
  expect(await rows("select COUNT(*) from Contacts where Last_Name = 'nobody'")).toEqual([[0]]);
  const deals = getRecordService(ctx);
  for (const Amount of [0.1, 0.2])
    await deals.create("Deals", {
      Deal_Name: "Q-sum",
      Account_Name: { module: "Accounts", id: ids.acme },
      Stage: "Qualification",
      Closing_Date: "2026-12-31",
      Amount,
    } as never);
  expect(
    await rows("select SUM(Amount), AVG(Amount), MAX(Amount) from Deals where Deal_Name = 'Q-sum'"),
  ).toEqual([[0.3, 0.15, 0.2]]);
});

it("gives each person their own rows and fields", async () => {
  const text = `select Last_Name, Mailing_City from Contacts where ${OURS}`;
  expect(await rows(text)).toHaveLength(4);
  const standard = (await listProfiles(ctx)).find(({ kind }) => kind === "standard");
  const limited = await cloneProfile(ctx, {
    sourceProfileId: String(standard?.id),
    name: "Queries",
  });
  await putFieldPermissions(ctx, {
    profileId: limited.id,
    module: "Contacts",
    fields: [{ field: "Mailing_City", access: "hidden" }],
  });
  const { ctx: person } = await addAccessTestMember(ctx, { profile: limited.id });
  // The sharing rules open records of others or not; the query follows the list.
  const listed = await getRecordService(person).list("Contacts", {
    viewId: (await getRecordService(person).listViews("Contacts"))[0]?.id ?? "",
    page: 1,
    perPage: 100,
  });
  const all = await rows("select id from Contacts limit 2000", {}, person);
  expect(all.length).toBe(listed.records.length);
  expect(await rows("select id from Contacts limit 2000")).not.toHaveLength(all.length);
  // The answer for a hidden field is the one for a field that does not exist.
  expect(await problem(rows(text, {}, person))).toContain('There is no field "Mailing_City"');
  expect(await problem(rows("select Nope from Contacts", {}, person))).toContain(
    'There is no field "Nope"',
  );
  expect(
    await problem(rows("select id from Contacts where Mailing_City = 'x'", {}, person)),
  ).toContain("queryField");
  const { ctx: stranger } = await createTestOrganization();
  expect(await rows(text, {}, stranger)).toEqual([]);
});

it("names what is wrong in a text", async () => {
  const check = (text: string) => problem(validateQuery(ctx, text));
  expect(await check("select id from Nothing")).toContain(
    'no module "Nothing". (line 1, column 16)',
  );
  expect(await check("select id from contacts")).toContain("queryModule");
  expect(await check("select id from Contacts where Last_Name > 3")).toContain("queryCompare");
  expect(await check("select id from Deals where Amount = 'much'")).toContain("queryValue");
  expect(await check("select Last_Name, COUNT(id) from Contacts")).toContain("queryGroup");
  expect(await check("select SUM(Last_Name) from Contacts")).toContain("queryAggregate");
  expect(await check("select Last_Name.Nope from Contacts")).toContain("queryField");
  expect(
    await check(
      "select Account_Name.Industry, Owner.x, Reporting_To.Last_Name, Reporting_To.Account_Name.Industry from Contacts",
    ),
  ).toContain("queryField");
  expect(await check("select id from Contacts limit 2001")).toContain("queryRange");
  expect(await check("select id from Contacts where Last_Name = {{x}}")).toBe("allowed");
  expect(await problem(rows("select id from Contacts where Last_Name = {{x}}"))).toContain(
    "queryParam",
  );
});

it("answers the code of a function for the person it runs for", async () => {
  const input = { name: "By city", apiName: "By_City", text: "" };
  expect(await problem(createQuery(ctx, input))).toContain("checkFields");
  await createQuery(ctx, {
    ...input,
    text: `select Last_Name from Contacts where ${OURS} and Mailing_City = {{city}}`,
  });
  expect(await problem(createQuery(ctx, { ...input, text: "x" }))).toContain("checkFields");
  expect(await problem(listQueries(member))).toContain("forbidden");
  const functions = getFunctions();
  const run = async (code: string) => {
    const made = await functions.create(ctx, {
      name: "Q",
      apiName: `q_${crypto.randomUUID().slice(0, 8)}`,
      description: "",
      category: "button",
    });
    await functions.save(ctx, made.id, { code, arguments: [] }, made.revision);
    const { runId } = await functions.runForButton(ctx, { functionId: made.id });
    return functions.getRun(ctx, runId);
  };
  expect(await run(`return crm.query("by_city", { city: "ankara" })`)).toMatchObject({
    status: "done",
    result: { records: [{ Last_Name: "Q-can" }], more: false },
  });
  expect(await run(`return crm.query("by_city")`)).toMatchObject({
    message: expect.stringContaining('The value of "city" is missing.'),
  });
  expect(await run(`return crm.query("Nope")`)).toMatchObject({
    message: expect.stringContaining("Query not found."),
  });
  expect(QUERY_LIMITS.rows).toBe(2000);
});
