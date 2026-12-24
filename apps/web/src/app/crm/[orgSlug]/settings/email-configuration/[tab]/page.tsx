import { getMailFont, listMailSignatures, listMembers } from "@crm/core";
import { listMemberAccess, listProfiles, listRoles } from "@crm/core/access";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { addOrganizationAddress } from "@/lib/definitions/actions";
import { titleMetadata } from "@/lib/page-language";
import { requireUser } from "@/lib/session";
import { EmailSettingsScreen } from "@/modules/email-settings/email-settings-screen";
import { configurationTabs } from "@/modules/email-settings/port";
import { listConnectedMailboxes } from "@/server/mail/mailboxes";
import {
  deleteSignatureAction,
  saveMailFontAction,
  saveSignatureAction,
} from "../../personal-settings/actions";

export const generateMetadata = titleMetadata("shell.settings");

export default async function EmailConfigurationTabPage({
  params,
}: {
  params: Promise<{ orgSlug: string; tab: string }>;
}) {
  const { orgSlug, tab } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "emailSettings");
  const selected = configurationTabs.find((item) => item.id === tab && !("disabled" in item));
  if (!selected) notFound();
  const t = await getUiTranslations();
  const [user, signatures, font, members, access] = await Promise.all([
    requireUser(`/crm/${orgSlug}`),
    listMailSignatures(ctx.userId),
    getMailFont(ctx.userId),
    listMembers(ctx),
    // Names of roles and profiles show only to those who may manage them.
    Promise.all([listMemberAccess(ctx), listRoles(ctx), listProfiles(ctx)]).catch(() => null),
  ]);
  const accounts = await listConnectedMailboxes(ctx, user);
  const accessOf = (userId: string) => {
    const own = access?.[0].find((row) => row.userId === userId);
    return {
      role: access?.[1].find((role) => role.id === own?.roleId)?.name ?? "",
      profile: access?.[2].find((profile) => profile.id === own?.profileId)?.name ?? "",
    };
  };
  return (
    <>
      <PageTitle title={t("shell.settings")} />
      <EmailSettingsScreen
        orgSlug={orgSlug}
        initialTab={selected.id}
        data={{
          accounts: accounts.map((account) => account.address),
          signatures,
          font,
          profiles: access?.[2].map(({ id, name }) => ({ id, name })) ?? [],
          users: members.map(({ userId, name }) => ({ id: userId, name, ...accessOf(userId) })),
        }}
        saveFont={saveMailFontAction.bind(null, orgSlug)}
        signatureActions={{
          save: saveSignatureAction.bind(null, orgSlug),
          remove: deleteSignatureAction.bind(null, orgSlug),
        }}
        addressActions={{
          add: addOrganizationAddress.bind(null, orgSlug),
        }}
      />
    </>
  );
}
