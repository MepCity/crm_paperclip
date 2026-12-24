import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ProgramsFrame } from "@/modules/partner-programs/frame";
import { ProgramScreen } from "@/modules/partner-programs/program-view";
import { partnerPrograms } from "@/server/partners";

export const generateMetadata = titleMetadata("shell.partner-programs");

export default async function PartnerProgramPage({
  params,
}: {
  params: Promise<{ orgSlug: string; id: string }>;
}) {
  const { orgSlug, id } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "managePartners");
  const [view, form] = await Promise.all([
    partnerPrograms()
      .view(ctx, id)
      .catch((error) => {
        if (isAppError(error) && error.code === "not_found") notFound();
        throw error;
      }),
    partnerPrograms().form(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ProgramsFrame>
        <ProgramScreen orgSlug={orgSlug} view={view} form={form} />
      </ProgramsFrame>
    </>
  );
}
