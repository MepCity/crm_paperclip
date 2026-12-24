import { NotFoundError } from "@crm/core";
import { z } from "zod";
import { apiRoute } from "@/lib/api/server";
import { stagingPortalLink } from "@/server/portals";

export const dynamic = "force-dynamic";

const uuidSchema = z.string().uuid();

/**
 * Test/staging only: retrieves the staging invite or reset link for a customer's portal identity.
 * ADR 0019a §1/§5: in production, tokens travel strictly through email links; this endpoint
 * returns 404 in production, requires admin.managePortals, and strictly scopes to the caller's org.
 */
export const GET = apiRoute<{ id: string }>(
  async ({ ctx, params }) => {
    if (!uuidSchema.safeParse(params.id).success) throw new NotFoundError();
    const link = await stagingPortalLink(ctx, params.id, "Contacts");
    if (!link) throw new NotFoundError("No staging link found.");
    return link;
  },
  { permission: { admin: "managePortals" } },
);
