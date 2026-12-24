import { isAppError, ValidationError } from "@crm/core/errors";
import { foldCase } from "@crm/core/text";
import { z } from "zod";
import { TAGS_BIN_PERMISSIONS } from "@/lib/api/route-permissions";
import { encodeError } from "@/lib/api/wire/errors";
import { getTagService } from "@/lib/records";
import { defineTool, type ToolContext } from "../tool";
import { moduleInput, readModule } from "./modules";
import { assertAllowed, idsInput, type RowResult, refusalOf, rowsAnswer } from "./writing";

const TAGS_NAMED = 200;

const tagInput = z.strictObject({
  module: moduleInput,
  ids: idsInput.describe("Ids of the records."),
  tags: z.array(z.string().trim().min(1).max(100)).min(1).max(10).describe("Names of the tags."),
});

/** Changes the tags of one record after the other, as the API does it with one record. */
async function changeTags(
  tools: ToolContext,
  { module: name, ids, tags }: z.output<typeof tagInput>,
  action: "add" | "remove",
) {
  const module = await readModule(tools, name);
  const { apiName } = module;
  await assertAllowed(tools, TAGS_BIN_PERMISSIONS[action] ?? { admin: "dataManagement" }, apiName);
  const service = getTagService(tools.ctx);
  const known = await service.listTags(apiName);
  const byName = new Map(known.map((tag) => [foldCase(tag.name), tag.id]));
  const missing = tags.filter((tag) => !byName.has(foldCase(tag)));
  if (missing.length)
    throw new ValidationError({
      tags: [
        `${apiName} has no tag ${missing.map((tag) => `"${tag}"`).join(", ")}. New tags are made in the settings. There are: ${
          known
            .slice(0, TAGS_NAMED)
            .map((tag) => tag.name)
            .join(", ") || "none"
        }.`,
      ],
    });
  const chosen = tags.map((tag) => byName.get(foldCase(tag)) as string);
  const results: RowResult[] = [];
  for (const [index, id] of ids.entries())
    try {
      if (action === "add") await service.addTags(apiName, id, chosen);
      else await service.removeTags(apiName, id, chosen);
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
  description:
    "Adds tags to up to 100 records of one module. Only tags that the module has already; an unknown name is refused with the list of them. A tag that a record has stays once, so repeating the call is safe. The answer has one result per record.",
  access: "execute",
  effect: { destructive: false, idempotent: true },
  input: tagInput,
  module: ({ module }) => module,
  run: (tools, input) => changeTags(tools, input, "add"),
});

export const postRemoveTags = defineTool({
  name: "postRemoveTags",
  title: "Remove tags",
  description:
    "Takes tags off up to 100 records of one module; the tags themselves stay. Repeating the call is safe. The answer has one result per record.",
  access: "execute",
  effect: { destructive: true, idempotent: true },
  input: tagInput,
  module: ({ module }) => module,
  run: (tools, input) => changeTags(tools, input, "remove"),
});
