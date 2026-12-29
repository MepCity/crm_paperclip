import { type OrgContext, withOrg } from "@crm/core";
import { organizationAddressEditSchema } from "@crm/core/definitions";
import {
  ConflictError,
  errorText,
  NotFoundError,
  parseInput,
  ValidationError,
} from "@crm/core/errors";
import { ConnectorError, createGmailConnector } from "@crm/core/mail/gmail";
import { normalizeMailAddress } from "@crm/core/mail/service";
import { createPostgresCredentialStore, markGoogleAccessExpired } from "@crm/core/mail/storage";
import { mailboxOwnerKey } from "@crm/core/mail/types";
import { sql } from "@crm/db";
import { z } from "zod";
import { noteSettings } from "@/server/audit-log/record";
import { googleMailConfig } from "./google-connection";
import { changeMailSending } from "./sending";
import { mailStates } from "./state";

const settingsInput = z.strictObject({
  action: z.literal("sender_policy"),
  defaultAddressId: z.uuid().nullable(),
  canChoose: z.boolean(),
});
const addressChange = z.discriminatedUnion("action", [
  settingsInput,
  z.strictObject({ action: z.literal("verify"), id: z.uuid() }),
  z.strictObject({ action: z.literal("delete"), id: z.uuid() }),
  organizationAddressEditSchema.extend({ action: z.literal("edit"), id: z.uuid() }),
]);

export async function organizationSenderSettings(ctx: OrgContext) {
  const {
    rows: [row],
  } = await withOrg(ctx, (tx) =>
    tx.execute(sql`
    SELECT default_address_id, can_choose FROM mail_sender_settings
    WHERE organization_id = ${ctx.orgId}`),
  );
  return {
    defaultAddressId: row?.default_address_id ? String(row.default_address_id) : null,
    canChoose: row?.can_choose !== false,
  };
}

async function saveSenderSettings(ctx: OrgContext, settings: z.infer<typeof settingsInput>) {
  const saved = await withOrg(ctx, async (tx) => {
    await tx.execute(sql`SELECT id FROM organizations WHERE id = ${ctx.orgId} FOR NO KEY UPDATE`);
    const before = await organizationSenderSettings(ctx);
    if (
      settings.defaultAddressId === before.defaultAddressId &&
      settings.canChoose === before.canChoose
    )
      return false;
    if (
      settings.defaultAddressId !== null &&
      settings.defaultAddressId !== before.defaultAddressId
    ) {
      const { rows } = await tx.execute(sql`
        SELECT id FROM organization_email_addresses
        WHERE organization_id = ${ctx.orgId} AND id = ${settings.defaultAddressId}
          AND public.organization_mail_sender_usable(id) FOR SHARE`);
      if (!rows.length)
        throw new ConflictError(
          errorText(
            "mailDefaultSenderUnavailable",
            "The default organization sender is unavailable. Ask your administrator to check it.",
          ),
        );
    }
    await tx.execute(sql`
      INSERT INTO mail_sender_settings (organization_id, default_address_id, can_choose)
      VALUES (${ctx.orgId}, ${settings.defaultAddressId}, ${settings.canChoose})
      ON CONFLICT (organization_id) DO UPDATE
      SET default_address_id = excluded.default_address_id, can_choose = excluded.can_choose`);
    return true;
  });
  if (saved) await noteSettings(ctx, { area: "organization_mail_senders", action: "updated" });
  return { result: "sender_policy_saved" as const };
}

/** The settings route checks emailSettings before calling this service. */
export async function changeOrganizationAddress(ctx: OrgContext, input: unknown) {
  if ((input as { action?: unknown } | null)?.action === "sending")
    return changeMailSending(ctx, input);
  const change = parseInput(addressChange, input);
  if (change.action === "sender_policy") return saveSenderSettings(ctx, change);
  const { id } = change;
  const own = sql`organization_id = ${ctx.orgId} AND id = ${id}`;
  if (change.action === "edit") {
    const { displayName, profileIds } = change;
    await withOrg(ctx, async (tx) => {
      if (profileIds) {
        const { rows } = await tx.execute(sql`
          SELECT id FROM access_profiles WHERE organization_id = ${ctx.orgId}
          AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(profileIds)}::jsonb)::uuid)`);
        if (rows.length !== new Set(profileIds).size) throw new ValidationError({});
      }
      const { rows } = await tx.execute(sql`
        UPDATE organization_email_addresses SET display_name = ${displayName},
          profile_ids = ${profileIds && JSON.stringify(profileIds)}::jsonb
        WHERE ${own} RETURNING id`);
      if (!rows.length) throw new NotFoundError();
    });
    return { result: "saved" as const };
  }
  if (change.action === "delete") {
    await withOrg(ctx, async (tx) => {
      await tx.execute(sql`SELECT id FROM organizations WHERE id = ${ctx.orgId} FOR NO KEY UPDATE`);
      if ((await organizationSenderSettings(ctx)).defaultAddressId === id)
        throw new ConflictError(
          errorText(
            "mailCannotDeleteDefault",
            "Choose a different default sender before deleting this address.",
          ),
        );
      const { rows } = await tx.execute(
        sql`DELETE FROM organization_email_addresses WHERE ${own} RETURNING id`,
      );
      if (!rows.length) throw new NotFoundError();
      await tx.execute(sql`
        UPDATE mail_outbox SET status = 'failed', last_error = 'organization_sender_deleted'
        WHERE organization_id = ${ctx.orgId} AND organization_address_id = ${id} AND status = 'queued'`);
    });
    return { result: "deleted" as const };
  }

  const {
    rows: [row],
  } = await withOrg(ctx, (tx) =>
    tx.execute(sql`
      SELECT a.address_normalized, a.delivery_mailbox_id,
        public.organization_mail_sender_usable(a.id) AS usable
      FROM organization_email_addresses a
      WHERE a.organization_id = ${ctx.orgId} AND a.id = ${id}`),
  );
  if (!row) throw new NotFoundError();
  if (row.usable) return { result: "verified" as const };
  const { repository } = await mailStates.open(ctx);
  const [box] = await repository.mailboxesOf(ctx.orgId, ctx.userId);
  if (box?.status !== "connected" || !box.credentialRef || !box.address)
    return { result: "noMailbox" as const };
  const options = googleMailConfig();
  if (!options || ctx.sandboxOf) return { result: "unavailable" as const };

  const connector = createGmailConnector({
    ...options,
    credentials: createPostgresCredentialStore(ctx.orgId),
  });
  const credentialRef = box.credentialRef;
  const googleAddress = normalizeMailAddress(box.address);
  let aliases: Awaited<ReturnType<typeof connector.listSendAs>>;
  try {
    aliases = await connector.listSendAs({ organizationId: ctx.orgId, id: box.id, credentialRef });
  } catch (error) {
    if (error instanceof ConnectorError && error.code === "auth_revoked") {
      await markGoogleAccessExpired(ctx.orgId, box.id, credentialRef);
      return { result: "noMailbox" as const };
    }
    if (error instanceof ConnectorError && error.code === "disconnected")
      return { result: "noMailbox" as const };
    return { result: "unavailable" as const };
  }
  const matches = aliases.filter(
    (alias) =>
      normalizeMailAddress(alias.sendAsEmail) ===
      normalizeMailAddress(String(row.address_normalized)),
  );
  if (!matches.some((alias) => alias.isPrimary || alias.verificationStatus === "accepted"))
    return {
      result: matches.some((alias) => alias.verificationStatus === "pending")
        ? ("pending" as const)
        : ("missing" as const),
    };

  return repository.transaction(ctx.orgId, mailboxOwnerKey(ctx.userId), () =>
    withOrg(ctx, async (tx) => {
      // The grant that answered the list must still be the administrator's current grant.
      const { rows } = await tx.execute(sql`
        UPDATE organization_email_addresses a SET status = 'verified',
          delivery_mailbox_id = ${box.id}, verified_mailbox_address = ${googleAddress}
        WHERE a.organization_id = ${ctx.orgId} AND a.id = ${id}
          AND a.delivery_mailbox_id IS NOT DISTINCT FROM ${row.delivery_mailbox_id}
          AND EXISTS (
          SELECT 1 FROM mail_mailboxes b JOIN memberships m
            ON (m.organization_id, m.user_id) = (b.organization_id, b.owner_user_id)
          WHERE b.organization_id = a.organization_id AND b.id = ${box.id}
            AND b.owner_user_id = ${ctx.userId} AND b.status = 'connected'
            AND b.credential_ref = ${credentialRef}
        ) RETURNING a.id`);
      return { result: rows.length ? ("verified" as const) : ("unavailable" as const) };
    }),
  );
}
