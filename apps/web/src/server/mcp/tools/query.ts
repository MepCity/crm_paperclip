import { QUERY_LIMITS } from "@crm/core/queries/language";
import { z } from "zod";
import { answerQuery } from "@/server/developer/queries";
import { defineTool, fittingRows } from "../tool";
import { plainValue } from "../values";

export const executeCOQLQuery = defineTool({
  name: "executeCOQLQuery",
  title: "Query records",
  description: `Answers a SELECT over the records this person may see. Take it for sums, averages, counts per group, and for fields of related records.
Form: SELECT fields FROM Module WHERE … GROUP BY … ORDER BY … LIMIT n OFFSET n. API names only, no *, no JOIN, no subqueries.
Related records: a dot follows a lookup, for example Account_Name.Industry, over two modules at most.
Calculations: COUNT(*), COUNT, SUM, AVG, MIN, MAX, with AS for a name.
Conditions: = != < <= > >=, IN (…), BETWEEN … AND …, LIKE '%text%', IS NULL, IS NOT NULL, AND, OR, brackets. Texts in single quotes, dates as '2026-01-31', date-times as '2026-01-31T09:00:00+03:00', lookups by the id of the record.
Example: SELECT Stage, COUNT(*) AS deals, SUM(Amount) AS total FROM Deals WHERE Closing_Date BETWEEN '2026-01-01' AND '2026-12-31' GROUP BY Stage ORDER BY total DESC
Amounts are in the currency of each record: with several, add Currency to SELECT and GROUP BY, never add them up.
Without LIMIT it gives ${QUERY_LIMITS.defaultRows} rows; ${QUERY_LIMITS.rows} are the most. The query reads only.`,
  access: "read",
  input: z.strictObject({
    query: z.string().trim().min(1).max(QUERY_LIMITS.text),
    parameters: z
      .record(z.string().max(50), z.union([z.string().max(2000), z.number(), z.boolean()]))
      .optional()
      .describe("Values for {{name}} in the query."),
  }),
  async run(tools, input) {
    const [result, names] = await Promise.all([
      answerQuery(tools.ctx, input.query, input.parameters ?? {}),
      tools.names(),
    ]);
    const { rows, cut } = fittingRows(
      result.rows.map((row) =>
        row.map((value, index) => plainValue(result.columns[index]?.field ?? null, value, names)),
      ),
    );
    return {
      columns: result.columns.map(({ key }) => key),
      rows,
      ...(result.more || cut
        ? {
            more: true,
            note: "There are more rows. Go on with LIMIT and OFFSET, or add conditions.",
          }
        : {}),
    };
  },
});
