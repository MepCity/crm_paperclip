import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { getBlueprintRunner } from "@/lib/blueprints";
import { titleMetadata } from "@/lib/page-language";
import { getRecordHistoryService, getRecordService } from "@/lib/records";
import { requireOrgContext, requireUser } from "@/lib/session";
import { parseWorkqueuePeriod } from "@/modules/workqueue/periods";
import { isQueueId, loadWorkqueue, type QueueData } from "@/modules/workqueue/queues";
import { Workqueue } from "@/modules/workqueue/workqueue";
import { hasSeenWorkQueueWelcome } from "@/server/personal-settings/work-queue";
import { dismissWorkQueueWelcome } from "./actions";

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
  const selected = isQueueId(queue) ? queue : "tasks";
  const service = getRecordService(ctx);
  const history = getRecordHistoryService(ctx);
  const now = new Date();
  const options = { period, timeZone: ctx.timeZone ?? "UTC" };
  // Only the chosen queue is read; the others are counted, each on its own.
  const [{ counts, opened }, jobs] = await Promise.all([
    loadWorkqueue(service, history, selected, page, now, options),
    getBlueprintRunner().waiting(ctx),
  ]);
  const queues: QueueData[] = opened ? [opened] : [];
  const accessDenied = opened === null;
  const showWelcome = !(await hasSeenWorkQueueWelcome(user.id));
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
        counts={counts}
        blueprintCount={jobs.length}
        page={page}
        period={period}
        queue={selected}
        showWelcome={showWelcome}
        onWelcomeDismissed={dismissWorkQueueWelcome}
      />
    </>
  );
}
