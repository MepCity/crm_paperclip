import { apiRoute } from "@/lib/api/server";
import { uploadForField } from "@/server/record-files";

export const dynamic = "force-dynamic";

/** One file for an image or file field; the record that is saved with its id keeps it. */
export const POST = apiRoute<{ module: string }>(
  async ({ ctx, params, query, request }) => ({
    data: [await uploadForField(ctx, params.module, query.field, request)],
  }),
  {
    permission: {
      anyOf: [
        { module: "$module", action: "create" },
        { module: "$module", action: "edit" },
      ],
    },
  },
);
