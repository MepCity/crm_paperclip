import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { pageTranslations, titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ProgramsFrame } from "@/modules/partner-programs/frame";
import { PartnerPortalPanel } from "@/modules/partner-programs/portal-panel";
import { ProgramScreen } from "@/modules/partner-programs/program-view";
import { partnerPortal, partnerPrograms } from "@/server/partners";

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
  const portal = await partnerPortal().view(ctx, id);
  const t = await pageTranslations();
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ProgramsFrame>
        <ProgramScreen
          orgSlug={orgSlug}
          view={view}
          form={form}
          extraTab={t("partners.portal.tab")}
        >
          <PartnerPortalPanel
            orgSlug={orgSlug}
            programId={id}
            tiered={view.program.kind === "tiered"}
            view={portal}
          />
        </ProgramScreen>
      </ProgramsFrame>
    </>
  );
}
