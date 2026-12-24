import { NotFoundError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { RequestScreen } from "@/modules/team-modules/request-screen";
import { myRequest } from "@/server/team-modules/requests";

export const generateMetadata = titleMetadata("shell.my-requests");

export default async function RequestPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string; recordId: string }>;
}) {
  const { orgSlug, module, recordId } = await params;
  const ctx = await requireOrgContext(orgSlug);
  // Somebody else's request answers like one that never was.
  const { record, ...request } = await myRequest(
    ctx,
    decodeURIComponent(module),
    decodeURIComponent(recordId),
  ).catch((error: unknown) => {
    if (error instanceof NotFoundError) notFound();
    throw error;
  });
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.my-requests")} />
      <RequestScreen orgSlug={orgSlug} {...request} values={record.fields} />
    </>
  );
}
