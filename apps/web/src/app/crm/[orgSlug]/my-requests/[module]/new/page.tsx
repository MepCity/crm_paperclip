import { NotFoundError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { RequestForm } from "@/modules/team-modules/request-form";
import { requestForm } from "@/server/team-modules/requests";

export const generateMetadata = titleMetadata("shell.my-requests");

export default async function NewRequestPage({
  params,
}: {
  params: Promise<{ orgSlug: string; module: string }>;
}) {
  const { orgSlug, module } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const form = await requestForm(ctx, decodeURIComponent(module)).catch((error: unknown) => {
    if (error instanceof NotFoundError) notFound();
    throw error;
  });
  if (!form.module.open) notFound();
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.my-requests")} />
      <RequestForm orgSlug={orgSlug} {...form} />
    </>
  );
}
