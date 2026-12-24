import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ProgramsFrame } from "@/modules/partner-programs/frame";
import { ProgramList } from "@/modules/partner-programs/program-list";
import { partnerPrograms } from "@/server/partners";

export const generateMetadata = titleMetadata("shell.partner-programs");

export default async function PartnerProgramsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "managePartners");
  const programs = await partnerPrograms().list(ctx);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ProgramsFrame>
        <ProgramList orgSlug={orgSlug} programs={programs} />
      </ProgramsFrame>
    </>
  );
}
