import { getAccountSecurity } from "@crm/core/security";
import { AuthTitle } from "@/components/auth/auth-scene";
import { pageTranslations, titleMetadata } from "@/lib/page-language";
import { readNextParam } from "@/lib/safe-next-path";
import { requireUser } from "@/lib/session";
import { AccountSecurityScreen } from "@/modules/account-security/account-security-screen";

export const generateMetadata = titleMetadata("security.account.title");

/**
 * Outside of every organization on purpose: an organization that asks for a second step or a new
 * password cannot be opened before this page did its work.
 */
export default async function AccountSecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const next = readNextParam((await searchParams).next);
  const user = await requireUser(`/account/security?next=${encodeURIComponent(next)}`);
  const t = await pageTranslations();
  return (
    <>
      <AuthTitle intro={t("security.account.intro")}>{t("security.account.title")}</AuthTitle>
      <AccountSecurityScreen security={await getAccountSecurity(user)} next={next} />
    </>
  );
}
