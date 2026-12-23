import { recordSignals } from "@crm/core/signals";
import { apiRoute } from "@/lib/api/server";
import { signalReader } from "@/lib/signals";

export const dynamic = "force-dynamic";

type Params = { module: string; recordId: string };

/** What customers did, on the page of one record (ADR 0038). */
export const GET = apiRoute<Params>(
  ({ ctx, params, query }) =>
    recordSignals(
      ctx,
      () => signalReader(ctx),
      { module: params.module, id: params.recordId },
      { cursor: query.cursor },
    ),
  { permission: { module: "$module", action: "view" } },
);
