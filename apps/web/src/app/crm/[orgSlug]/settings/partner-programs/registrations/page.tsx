import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ProgramsFrame } from "@/modules/partner-programs/frame";
import { RegistrationSettingsForm } from "@/modules/partner-programs/registration-settings";
import { partnerRegistrations } from "@/server/partners";

export const generateMetadata = titleMetadata("shell.partner-programs");

export default async function RegistrationSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "managePartners");
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ProgramsFrame>
        <RegistrationSettingsForm
          orgSlug={orgSlug}
          form={await partnerRegistrations().settings(ctx)}
        />
      </ProgramsFrame>
    </>
  );
}
