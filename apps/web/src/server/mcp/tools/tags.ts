import { isAppError, ValidationError } from "@crm/core/errors";
import { foldCase } from "@crm/core/text";
import { z } from "zod";
import { TAGS_BIN_PERMISSIONS } from "@/lib/api/route-permissions";
import { encodeError } from "@/lib/api/wire/errors";
import { getTagService } from "@/lib/records";
import { defineTool, type ToolContext } from "../tool";
import { moduleInput, readModule } from "./modules";
import {
  assertAllowed,
  idsInput,
  MAX_ROWS,
  type RowResult,
  refusalOf,
  rowsAnswer,
} from "./writing";

const TAGS_NAMED = 200;

const tagInput = z.strictObject({
  module: moduleInput,
  ids: idsInput,
  tags: z.array(z.string().trim().min(1).max(100)).min(1).max(10),
});

/** Changes the tags of one record after the other, as the API does it with one record. */
async function changeTags(
  tools: ToolContext,
  { module: name, ids, tags }: z.output<typeof tagInput>,
  action: "add" | "remove",
  createMissing = false,
) {
  const module = await readModule(tools, name);
  const { apiName } = module;
  await assertAllowed(tools, TAGS_BIN_PERMISSIONS[action] ?? { admin: "dataManagement" }, apiName);
  const service = getTagService(tools.ctx);
  const known = await service.listTags(apiName);
  const byName = new Map(known.map((tag) => [foldCase(tag.name), tag.id]));
  const missing = tags.filter((tag) => !byName.has(foldCase(tag)));
  if (missing.length && !createMissing)
    throw new ValidationError({
      tags: [
        `${apiName} has no tag ${missing.map((tag) => `"${tag}"`).join(", ")}. ${
          action === "add" ? "If the person wants a new one, call again with create_missing. " : ""
        }There are: ${
          known
            .slice(0, TAGS_NAMED)
            .map((tag) => tag.name)
            .join(", ") || "none"
        }.`,
      ],
    });
  const chosen = async () => {
    // As on the pages, whoever may tag records makes the tags they need.
    for (const tag of missing)
      if (!byName.has(foldCase(tag)))
        byName.set(foldCase(tag), (await service.createTag(apiName, { name: tag })).id);
    return tags.map((tag) => byName.get(foldCase(tag)) as string);
  };
  const results: RowResult[] = [];
  for (const [index, id] of ids.entries())
    try {
      if (action === "add") {
        // The record is checked first: a refused call leaves no new tag behind.
        await service.addTags(apiName, id, []);
        await service.addTags(apiName, id, await chosen());
      } else await service.removeTags(apiName, id, await chosen());
      results.push({ row: index + 1, id, status: action === "add" ? "tagged" : "untagged" });
    } catch (error) {
      if (!isAppError(error)) console.error("Unexpected error while changing tags", error);
      const refusal = refusalOf(module, {}, encodeError(error).body);
      results.push({ row: index + 1, id, status: "refused", ...refusal });
    }
  return rowsAnswer(module, results);
}

export const postAddTags = defineTool({
  name: "postAddTags",
  title: "Add tags",
  description: `Adds tags, by name, to up to ${MAX_ROWS} records of one module. An unknown name is refused with the list of the tags there are, unless create_missing is true.`,
  access: "execute",
  effect: { destructive: false, idempotent: true },
  input: tagInput.extend({
    create_missing: z
      .boolean()
      .default(false)
      .describe("Makes tags that the module does not have."),
  }),
  module: ({ module }) => module,
  run: (tools, { create_missing, ...input }) => changeTags(tools, input, "add", create_missing),
});

export const postRemoveTags = defineTool({
  name: "postRemoveTags",
  title: "Remove tags",
  description: `Takes tags, by name, off up to ${MAX_ROWS} records of one module; the tags themselves stay.`,
  access: "execute",
  effect: { destructive: true, idempotent: true },
  input: tagInput,
  module: ({ module }) => module,
  run: (tools, input) => changeTags(tools, input, "remove"),
});
