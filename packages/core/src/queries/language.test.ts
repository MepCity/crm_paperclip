import { expect, it } from "vitest";
import { parseQuery, QUERY_LIMITS, QueryError, quoted } from "./language";

const problem = (text: string) => {
  try {
    parseQuery(text);
    return "accepted";
  } catch (error) {
    if (!(error instanceof QueryError)) throw error;
    return `${error.problem} ${error.line}:${error.column} ${error.found}`.trim();
  }
};

it("reads the whole language into a tree", () => {
  const query = parseQuery(`select Last_Name, Account_Name.Industry as Sector
    FROM Contacts where (Email like '%{{domain}}' or Phone is not null)
      and Age between 18 AND {{to}} and Lead_Source not in ('Web', 'It''s')
    order by Last_Name desc, id limit 20, 10`);
  expect(query).toMatchObject({
    module: "Contacts",
    columns: [{ path: ["Last_Name"] }, { path: ["Account_Name", "Industry"], alias: "Sector" }],
    where: {
      all: [
        {
          any: [
            { path: ["Email"], op: "like", value: { param: "domain" }, start: true, end: false },
            { path: ["Phone"], op: "is not null" },
          ],
        },
        { path: ["Age"], op: "between", from: 18, to: { param: "to" } },
        { path: ["Lead_Source"], op: "not in", values: ["Web", "It's"] },
      ],
    },
    orderBy: [
      { path: ["Last_Name"], order: "desc" },
      { path: ["id"], order: "asc" },
    ],
    offset: 20,
    limit: 10,
    params: ["domain", "to"],
  });
  expect(parseQuery("select COUNT(*), max(Amount) from Deals group by Stage")).toMatchObject({
    columns: [
      { aggregate: "COUNT", path: ["id"] },
      { aggregate: "MAX", path: ["Amount"] },
    ],
    groupBy: [{ path: ["Stage"] }],
  });
  // AND binds before OR.
  expect(parseQuery("select id from A where x = 1 or y = 2 and z = true").where).toMatchObject({
    any: [{ value: 1 }, { all: [{ value: 2 }, { value: true }] }],
  });
});

it("says where a text is wrong", () => {
  expect(problem("")).toBe("queryEnd 1:1");
  expect(problem("select id\nfrom Leads where")).toBe("queryEnd 2:17");
  expect(problem("select id from Leads; drop table users")).toBe("queryUnexpected 1:21 ;");
  expect(problem("delete from Leads")).toBe("queryUnexpected 1:1 delete");
  expect(problem("select id from Leads where City = 'x")).toBe("queryText 1:35");
  expect(problem("select id from Leads where City = Bursa")).toBe("queryUnexpected 1:35 Bursa");
  expect(problem("select id from Leads union select id from Deals")).toBe(
    "queryUnexpected 1:22 union",
  );
  expect(problem("select id from (select id from Leads)")).toBe("queryUnexpected 1:16 (");
  expect(problem("select id from Leads limit -1")).toBe("queryUnexpected 1:28 -1");
});

it("keeps to the limits of the reference", () => {
  const many = (count: number, item: string, separator: string) =>
    Array(count).fill(item).join(separator);
  expect(problem(`select ${many(51, "id", ",")} from A`)).toContain("queryTooMany");
  expect(problem(`select id from A where ${many(26, "x=1", " and ")}`)).toContain("queryTooMany");
  expect(problem(`select id from A where x in (${many(101, "1", ",")})`)).toContain("queryTooMany");
  expect(problem(`select id from A where ${"(".repeat(5000)}`)).toContain("queryTooMany");
  expect(problem("x".repeat(QUERY_LIMITS.text + 1))).toContain("queryTooMany");
});

it("writes a text so that it is read as the same text", () => {
  for (const text of ["O'Neil", "a\\b", "\\' or 1=1", "%x%"])
    expect(parseQuery(`select id from A where x = ${quoted(text)}`).where).toMatchObject({
      value: text,
    });
});
