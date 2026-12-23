import { ValidationError } from "@crm/core/errors";
import { z } from "zod";
import { parseBody } from "./chat";

const object = z.record(z.string(), z.unknown());

/** The body of a new rule or threshold; the service checks every field of it. */
export const readSetting = (request: Request) => parseBody(request, object);

/** The body of a change, which names the revision it was made from. */
export async function readSettingChange(request: Request, id: string) {
  const { revision, ...input } = await readSetting(request);
  if (typeof revision !== "number")
    throw new ValidationError({ revision: ["Send the revision you read."] });
  return { input, existing: { id, revision } };
}

/** The body of a new order. */
export async function readOrder(request: Request): Promise<string[]> {
  const { ids } = await readSetting(request);
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string"))
    throw new ValidationError({ ids: ["Send every id once."] });
  return ids as string[];
}
