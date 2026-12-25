import { ValidationError } from "@crm/core/errors";
import { z } from "zod";
import { getRecycleBinService } from "@/lib/recycle-bin";
import { defineTool, fittingRows } from "../tool";
import { moduleInput, readModule } from "./modules";
import { pageInput } from "./records";
import { idsInput } from "./writing";

/** More than a recycle bin holds; the service filters in memory. */
const ALL = 1_000_000;

export const getRecycleBinRecords = defineTool({
  name: "getRecycleBinRecords",
  title: "List the recycle bin",
  description:
    "What the person deleted in the last 60 days, newest first; what everybody deleted, for who manages the data.",
  access: "read",
  input: z.strictObject({
    module: moduleInput.optional(),
    name: z.string().trim().min(1).max(200).optional().describe("Part of the name."),
    deleted_on: z.string().max(10).optional().describe("A day as YYYY-MM-DD."),
    page: pageInput,
    per_page: z.number().int().min(1).max(100).default(20),
  }),
  module: ({ module }) => module,
  async run(tools, { module, name, deleted_on, page, per_page }) {
    if (module) await readModule(tools, module);
    const { entries, total } = await getRecycleBinService(tools.ctx).list({
      ...(module ? { module } : {}),
      ...(name ? { name } : {}),
      ...(deleted_on ? { deletedOn: { date: deleted_on } } : {}),
      ...{ page, perPage: per_page },
    });
    const { rows, cut } = fittingRows(
      entries.map((entry) => ({
        ...{ id: entry.id, module: entry.module, name: entry.name, record_id: entry.recordId },
        deleted_by: { id: entry.deletedBy, name: entry.deletedByName ?? "" },
        ...{ deleted_at: entry.deletedAt, gone_for_good_at: entry.expiresAt },
        ...(entry.relatedCount ? { deleted_with_it: entry.relatedCount } : {}),
      })),
    );
    return {
      ...{ entries: rows, found: total, page },
      ...(page * per_page < total ? { next_page: page + 1 } : {}),
      ...(cut ? { note: "Not all entries of this page fit. Ask for a smaller per_page." } : {}),
    };
  },
});

export const restoreRecycleBinRecords = defineTool({
  name: "restoreRecycleBinRecords",
  title: "Restore from the recycle bin",
  description:
    "Brings records back with what was deleted with them. Takes the ids of the deleted records, or of entries of getRecycleBinRecords. All come back or none.",
  access: "execute",
  effect: { destructive: false, idempotent: true },
  input: z.strictObject({ ids: idsInput }),
  async run({ ctx }, { ids }) {
    const bin = getRecycleBinService(ctx);
    const all = (await bin.list({ perPage: ALL })).entries;
    /** An entry by its own id, or by the id of its record, which is what other tools answer. */
    const entryOf = (id: string) => {
      const own = all.find((entry) => entry.id === id);
      const [record, another] = own ? [own] : all.filter((entry) => entry.recordId === id);
      return another ? undefined : record;
    };
    const entries = new Map(ids.map((id) => [id, entryOf(id)]));
    const missing = ids.filter((id) => !entries.get(id));
    if (missing.length)
      throw new ValidationError(
        {
          ids: missing.map(
            (id) => `${id} is not in the recycle bin, as far as the person sees it.`,
          ),
        },
        "Nothing was restored. getRecycleBinRecords gives what is there.",
      );
    await bin.restore([...new Set(ids.flatMap((id) => entries.get(id)?.id ?? []))]);
    return {
      done: ids.length,
      results: ids.map((id, index) => {
        const entry = entries.get(id);
        return {
          ...{ row: index + 1, status: "restored", module: entry?.module },
          ...{ record_id: entry?.recordId, name: entry?.name },
        };
      }),
    };
  },
});
