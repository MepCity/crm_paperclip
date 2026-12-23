import { ValidationError } from "@crm/core/errors";
import { type ApiHandlerInput, apiRoute } from "@/lib/api/server";
import { getBlueprintRunner } from "@/lib/blueprints";

export const dynamic = "force-dynamic";

type Params = { module: string; recordId: string };
/** Transition owners may act on records their profile does not open, so the blueprint decides. */
const memberOnly = "The blueprint service checks the transition owners and the record.";

/** The record is the one of the address, whatever the body says. */
async function form({ request, params }: ApiHandlerInput<Params>) {
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new ValidationError({ body: ["object"] });
  return { ...body, module: params.module, recordId: params.recordId };
}

/** Where the record stands and which transitions the member may take; 204 outside a process. */
export const GET = apiRoute<Params>(
  async ({ ctx, params }) => getBlueprintRunner().status(ctx, params.module, params.recordId),
  { permission: { memberOnly } },
);

/** Takes a transition and answers with the state after it. */
export const POST = apiRoute<Params>(
  async (input) => getBlueprintRunner().take(input.ctx, await form(input)),
  { permission: { memberOnly } },
);

/** Keeps a half-filled form. */
export const PUT = apiRoute<Params>(
  async (input) => getBlueprintRunner().saveDraft(input.ctx, await form(input)),
  { permission: { memberOnly } },
);
