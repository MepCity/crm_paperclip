import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ProgramsFrame } from "@/modules/partner-programs/frame";
import { ProgramEditor } from "@/modules/partner-programs/program-editor";
import { partnerPrograms } from "@/server/partners";

export const generateMetadata = titleMetadata("shell.partner-programs");

export default async function NewPartnerProgramPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "managePartners");
  const { currency, ...form } = await partnerPrograms().form(ctx);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ProgramsFrame>
        <ProgramEditor orgSlug={orgSlug} program={null} form={form} currency={currency} />
      </ProgramsFrame>
    </>
  );
}
