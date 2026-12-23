import { listOrganizationsForUser } from "@crm/core";
import { clientAddress } from "@crm/core/security";
import { headers } from "next/headers";
import { AuthTitle } from "@/components/auth/auth-scene";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Link } from "@/components/ui/link";
import { pageTranslations, titleMetadata } from "@/lib/page-language";
import { readNextParam } from "@/lib/safe-next-path";
import { requireUser } from "@/lib/session";

export const generateMetadata = titleMetadata("security.blocked.title");

export default async function BlockedAddressPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const next = readNextParam((await searchParams).next);
  const user = await requireUser(next);
  const t = await pageTranslations();
  const address = clientAddress(new Headers(await headers()));
  const others = (await listOrganizationsForUser(user.id)).filter(
    ({ slug }) => next !== `/crm/${slug}`,
  );
  return (
    <>
      <AuthTitle>{t("security.blocked.title")}</AuthTitle>
      <p className="auth-text">{t("security.blocked.text")}</p>
      <p className="auth-text">
        {address ? t("security.blocked.address", { address }) : t("security.blocked.unknown")}
      </p>
      <p className="auth-text">
        <Link href={next} className="auth-link">
          {t("security.blocked.retry")}
        </Link>
      </p>
      {others.length > 0 && (
        <div className="auth-text">
          <p>{t("security.blocked.others")}</p>
          <ul>
            {others.map(({ id, slug, name }) => (
              <li key={id}>
                <Link href={`/crm/${slug}`} className="auth-link">
                  {name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <SignOutButton />
    </>
  );
}
