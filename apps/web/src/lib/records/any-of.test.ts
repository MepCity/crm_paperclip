import { expect, test } from "vitest";
import { decodeCriteria, encodeCriteria } from "@/lib/api/wire/codec";
import { anyOf, anyOfIds } from "./any-of";
import { referenceCriteria } from "./parent-activities";

test.each([1, 500, 501, 1200])("asks for %i records in groups that the server takes", (count) => {
  const ids = Array.from({ length: count }, (_, index) => String(index + 1));
  const criteria = decodeCriteria(encodeCriteria(anyOfIds(ids)));
  const flat = (node: typeof criteria): unknown[] =>
    "group" in node ? node.group.flatMap(flat) : [node.value];
  expect(flat(criteria)).toEqual(ids);
  expect(anyOf([])).toEqual({ groupOperator: "or", group: [] });
});

test("takes the contacts and the deals of an account together", () => {
  const references = Array.from({ length: 999 }, (_, index) => ({
    module: "Deals",
    id: `${index}`,
  }));
  const criteria = referenceCriteria("Parent_Id", references);
  expect(() => decodeCriteria(encodeCriteria(criteria))).not.toThrow();
});
