import { isAppError } from "@crm/core/errors";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { titleMetadata } from "@/lib/page-language";
import { getRecordHistoryService, getRecordService } from "@/lib/records";
import { requireOrgContext, requireUser } from "@/lib/session";
import { parseWorkqueuePeriod } from "@/modules/workqueue/periods";
import { isQueueId, loadQueues } from "@/modules/workqueue/queues";
import { Workqueue } from "@/modules/workqueue/workqueue";

export const generateMetadata = titleMetadata("shell.workqueue");

export default async function WorkqueuePage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ page?: string; queue?: string; period?: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const user = await requireUser();
  const { page: pageParam, queue, period: periodParam } = await searchParams;
  const period = parseWorkqueuePeriod(periodParam);
  const requested = Number(pageParam ?? 1);
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
  let queues: Awaited<ReturnType<typeof loadQueues>> = [];
  let accessDenied = false;
  try {
    queues = await loadQueues(
      getRecordService(ctx),
      getRecordHistoryService(ctx),
      page,
      new Date(),
      { period, timeZone: ctx.timeZone ?? "UTC" },
    );
  } catch (error) {
    if (isAppError(error) && error.code === "forbidden") accessDenied = true;
    else throw error;
  }
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.workqueue")} />
      <Workqueue
        orgSlug={orgSlug}
        user={{
          id: user.id,
          name: user.name,
          role: ctx.role === "admin" ? t("app.roles.administrator") : t("app.roles.member"),
        }}
        accessDenied={accessDenied}
        queues={queues}
        page={page}
        period={period}
        queue={isQueueId(queue) ? queue : "tasks"}
      />
    </>
  );
}
