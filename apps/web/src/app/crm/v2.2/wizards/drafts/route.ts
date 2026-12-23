import { apiRoute } from "@/lib/api/server";
import { saveWizardDraft } from "@/server/wizards";

export const dynamic = "force-dynamic";

export const PUT = apiRoute(
  async ({ ctx, request }) => ({ data: await saveWizardDraft(ctx, await request.json()) }),
  { permission: { memberOnly: "A draft belongs to the person who writes it." } },
);
