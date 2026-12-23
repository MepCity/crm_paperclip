import { apiRoute } from "@/lib/api/server";
import { getWizards } from "@/server/wizards";

export const dynamic = "force-dynamic";

export const DELETE = apiRoute<{ draftId: string }>(
  async ({ ctx, params }) => {
    await getWizards().removeDraft(ctx, params.draftId);
    return { data: null };
  },
  { permission: { memberOnly: "A draft belongs to the person who writes it." } },
);
