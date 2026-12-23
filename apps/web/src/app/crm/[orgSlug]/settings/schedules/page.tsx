import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { getFunctionSchedules } from "@/lib/functions";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { ScheduleList } from "@/modules/schedules/schedule-list";

export const generateMetadata = titleMetadata("shell.settings");

export default async function SchedulesPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ScheduleList orgSlug={orgSlug} schedules={await getFunctionSchedules().list(ctx)} />
    </>
  );
}
