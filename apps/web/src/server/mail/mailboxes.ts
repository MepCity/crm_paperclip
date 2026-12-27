import type { OrgContext } from "@crm/core";
import { mailboxAddressSchema } from "@crm/core/mail/types";
import { isOwnConnected } from "./service";
import { mailStates } from "./state";

export type ComposeMailboxItem = {
  id: string;
  address: string;
  name?: string;
};

/**
 * Lists the authenticated actor's own connected mailboxes within the current organization.
 *
 * Rules:
 * - organizationId === ctx.orgId && ownerUserId === ctx.userId && status === "connected".
 * - Disconnected, error, other users' (no admin bypass), and other tenants' mailboxes are omitted.
 * - The login address is a fallback for legacy mailboxes without an address.
 * - Sorted by mailbox id ascending.
 * - Exact key set: only id, address, and optional name are exposed.
 */
export async function listConnectedMailboxes(
  ctx: OrgContext,
  actor?: { email?: string | null; name?: string | null } | null,
): Promise<ComposeMailboxItem[]> {
  const fallback = loginAddress(actor?.email);
  const { repository } = await mailStates.open(ctx);
  const boxes = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  const matching = boxes.filter((box) => isOwnConnected(ctx, box));
  matching.sort((a, b) => a.id.localeCompare(b.id));
  const name = actor?.name?.trim();
  return matching.flatMap((box) => {
    const address = box.address ?? fallback;
    return address ? [{ id: box.id, address, ...(name ? { name } : {}) }] : [];
  });
}

function loginAddress(email: string | null | undefined) {
  const parsed = mailboxAddressSchema.safeParse(email);
  return parsed.success ? parsed.data : null;
}

export async function ownPersonalMailbox(ctx: OrgContext, email: string) {
  const { repository } = await mailStates.open(ctx);
  const [box] = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  if (!box || box.status === "disconnected") return null;
  return {
    id: box.id,
    address: box.address ?? loginAddress(email) ?? "",
    status: box.status,
    ...(box.receiveEnabled ? { receiveEnabled: true } : {}),
  };
}
