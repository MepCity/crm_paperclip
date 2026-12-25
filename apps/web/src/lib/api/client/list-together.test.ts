import type { ListQuery, ListResult } from "@crm/core/records";
import { expect, it, vi } from "vitest";
import type { ClientRecordService } from "./http-record-service";
import { listTogether } from "./list-together";

const query = (stage: string, more: Partial<ListQuery> = {}): ListQuery => ({
  viewId: "all",
  page: 1,
  perPage: 20,
  filters: { field: "Stage", comparator: "equal", value: stage },
  ...more,
});
const result = (id: string): ListResult => ({
  records: [{ id, fields: {} }],
  page: 1,
  perPage: 20,
  moreRecords: false,
  sort: { field: "id", order: "asc" },
});
const nameOf = ({ filters }: ListQuery) => String((filters as { value?: unknown }).value);
const service = (
  together: ClientRecordService["listTogether"] = async (_, queries) =>
    queries.map((one) => result(nameOf(one))),
) => ({
  list: vi.fn(async (_: string, one: ListQuery) => result(nameOf(one))),
  listTogether: vi.fn(together),
});

it("reads the columns of a board with one request and gives each its own cards", async () => {
  const fake = service();
  const ask = (one: ListQuery) =>
    listTogether(fake as unknown as ClientRecordService, "Deals", one);
  const answers = await Promise.all([
    ...Array.from({ length: 10 }, (_, index) => ask(query(`s${index}`))),
    ask(query("s3", { page: 2 })),
  ]);
  expect(answers.map(({ records }) => records[0]?.id)).toEqual([
    ...Array.from({ length: 10 }, (_, index) => `s${index}`),
    "s3",
  ]);
  expect(fake.listTogether).toHaveBeenCalledTimes(1);
  // Another page is another list.
  expect(fake.list).toHaveBeenCalledTimes(1);
  await Promise.all(Array.from({ length: 51 }, (_, index) => ask(query(`t${index}`))));
  expect(fake.listTogether).toHaveBeenCalledTimes(2);
  expect(fake.list).toHaveBeenCalledTimes(2);
});

it("passes a refusal on to every column", async () => {
  const fake = service(async () => {
    throw new Error("refused");
  });
  const ask = (stage: string) =>
    listTogether(fake as unknown as ClientRecordService, "Deals", query(stage));
  const answers = await Promise.allSettled([ask("a"), ask("b")]);
  expect(answers.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
});
