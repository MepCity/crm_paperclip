import { getOrganizationTimeZone } from "@crm/core";
import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { getFunctionSchedules, getFunctions } from "@/lib/functions";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { ScheduleForm } from "@/modules/schedules/schedule-form";

export const generateMetadata = titleMetadata("shell.settings");

/** `create` opens the empty form. */
export default async function SchedulePage({
  params,
}: {
  params: Promise<{ orgSlug: string; scheduleId: string }>;
}) {
  const { orgSlug, scheduleId } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const schedule =
    scheduleId === "create"
      ? undefined
      : await getFunctionSchedules()
          .get(ctx, scheduleId)
          .catch((error) => {
            if (isAppError(error) && error.code === "not_found") notFound();
            throw error;
          });
  const [functions, users, timeZone, runs] = await Promise.all([
    getFunctions().choices(ctx, "schedule"),
    loadUsers(ctx),
    getOrganizationTimeZone(ctx.orgId),
    schedule ? getFunctions().runs(ctx, { scheduleId }) : [],
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ScheduleForm
        // Another revision is another starting point for the form.
        key={schedule ? `${schedule.id}:${schedule.revision}` : "create"}
        orgSlug={orgSlug}
        schedule={schedule}
        functions={functions.map(({ id, name }) => ({ id, name }))}
        users={users}
        timeZone={timeZone}
        runs={runs}
      />
    </>
  );
}
