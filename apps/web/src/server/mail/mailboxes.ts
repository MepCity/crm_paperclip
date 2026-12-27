import type { OrgContext } from "@crm/core";
import {
  mailSenderName,
  organizationAddressId,
  organizationSenderId,
} from "@crm/core/mail/sender-name";
import { mailSenderPolicy } from "@crm/core/mail/sender-policy";
import { mailboxAddressSchema } from "@crm/core/mail/types";
import { isOwnConnected } from "./service";
import { mailStates } from "./state";

export type ComposeMailboxItem = {
  id: string;
  address: string;
  name?: string;
};

/**
 * Lists personal senders first, followed by the usable addresses allowed by the actor’s profile.
 *
 * Rules:
 * - organizationId === ctx.orgId && ownerUserId === ctx.userId && status === "connected".
 * - Disconnected, error, other users' (no admin bypass), and other tenants' mailboxes are omitted.
 * - The login address is a fallback for legacy mailboxes without an address.
 * - Personal mailboxes are sorted by id.
 * - Exact key set: only id, address, and optional name are exposed.
 */
export async function listConnectedMailboxes(
  ctx: OrgContext,
  actor?: { email?: string | null; name?: string | null } | null,
  includeOrganization = true,
): Promise<ComposeMailboxItem[]> {
  const { repository } = await mailStates.open(ctx);
  const identity = repository.personalMailIdentity
    ? await repository.personalMailIdentity(ctx.orgId, ctx.userId)
    : actor;
  const fallback = loginAddress(identity?.email);
  const boxes = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  const matching = boxes.filter((box) => isOwnConnected(ctx, box));
  matching.sort((a, b) => a.id.localeCompare(b.id));
  const name = mailSenderName(identity?.name);
  const personal = matching.flatMap((box) => {
    const address = box.address ?? fallback;
    return address ? [{ id: box.id, address, ...(name ? { name } : {}) }] : [];
  });
  if (!includeOrganization) return personal;
  const senders = (await repository.organizationMailSenders?.(ctx.orgId, ctx.userId)) ?? [];
  return [
    ...personal,
    ...senders.map(({ id, address, displayName }) => ({
      id: organizationSenderId(id),
      address,
      name: mailSenderName(displayName) ?? "CRM",
    })),
  ];
}

export async function composeSenders(
  ctx: OrgContext,
  actor?: { email?: string | null; name?: string | null } | null,
) {
  const { repository } = await mailStates.open(ctx);
  const policy = await mailSenderPolicy(repository, ctx.orgId, ctx.userId);
  const senders = await listConnectedMailboxes(ctx, actor);
  const defaultId = policy.defaultAddressId
    ? (senders.find(({ id }) => organizationAddressId(id) === policy.defaultAddressId)?.id ?? null)
    : (senders.find(({ id }) => organizationAddressId(id) === null)?.id ?? null);
  const data = policy.canChoose ? senders : senders.filter(({ id }) => id === defaultId);
  return {
    data,
    policy: {
      ...policy,
      defaultUnavailable:
        policy.defaultUnavailable || Boolean(policy.defaultAddressId && !defaultId),
    },
    defaultId,
  };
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
