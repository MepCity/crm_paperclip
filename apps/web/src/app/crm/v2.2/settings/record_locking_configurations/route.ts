import type { ModuleApiName } from "@crm/core/records";
import { parseLockingInput } from "@crm/core/records/locking-input";
import { type ApiHandlerInput, apiRoute } from "@/lib/api/server";
import { getRecordService } from "@/lib/records";

export const dynamic = "force-dynamic";

/** One configuration per module, named by the `module` query parameter. */
const customize = { admin: "moduleCustomization" } as const;
const target = ({ ctx, query }: ApiHandlerInput<Record<string, string>>) => ({
  locking: getRecordService(ctx).locking,
  module: (query.module ?? "") as ModuleApiName,
});

export const GET = apiRoute(
  async (input) => {
    const { locking, module } = target(input);
    return locking.setup(module);
  },
  { permission: customize },
);

export const PUT = apiRoute(
  async (input) => {
    const { locking, module } = target(input);
    const body: unknown = await input.request.json().catch(() => null);
    return locking.configure(module, parseLockingInput(body));
  },
  { permission: customize },
);

/** Unlocks every record of the module. */
export const DELETE = apiRoute(
  async (input) => {
    const { locking, module } = target(input);
    await locking.remove(module);
    return null;
  },
  { permission: customize },
);
