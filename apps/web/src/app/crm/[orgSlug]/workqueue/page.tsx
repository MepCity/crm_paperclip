import { userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { readableQueueView } from "@crm/core/work-queues/types";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { ApiProvider } from "@/lib/api/client/provider";
import { getBlueprintRunner } from "@/lib/blueprints";
import { titleMetadata } from "@/lib/page-language";
import { getPageRecords, getRecordHistoryService } from "@/lib/records";
import { requireOrgContext, requireUser } from "@/lib/session";
import {
  activityQueueIds,
  isQueueHidden,
  OFFERS_USER_CHOICE,
  openedQueue,
  queueRows,
} from "@/modules/workqueue/layout";
import { loadMadeQueue } from "@/modules/workqueue/made-queues";
import { parseWorkqueuePeriod } from "@/modules/workqueue/periods";
import { isQueueId, loadQueueCounts, loadWorkqueue } from "@/modules/workqueue/queues";
import { parseQueueSort } from "@/modules/workqueue/sort";
import { Workqueue } from "@/modules/workqueue/workqueue";
import { hasSeenWorkQueueWelcome } from "@/server/personal-settings/work-queue";
import { loadQueueLayout, queueModuleGate } from "@/server/work-queues";
import { dismissWorkQueueWelcome } from "./actions";

export const generateMetadata = titleMetadata("shell.workqueue");

export default async function WorkqueuePage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<
    Partial<Record<"page" | "view" | "queue" | "period" | "sort", string | string[]>>
  >;
}) {
  const { orgSlug } = await params;
  const ctx = await requireOrgContext(orgSlug);
  const user = await requireUser();
  const query = await searchParams;
  const period = parseWorkqueuePeriod(query.period);
  const sort = parseQueueSort(query.sort);
  const requested = Number(query.page ?? 1);
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
  const named = (value: string | string[] | undefined) =>
    typeof value === "string" && value ? value : undefined;
  const { views, preferences } = await loadQueueLayout(ctx);
  const {
    view,
    queue: selected,
    missing,
  } = openedQueue(views, { view: named(query.view), queue: named(query.queue) }, preferences);
  const rows = queueRows(view);
  const service = getPageRecords(ctx);
  const history = getRecordHistoryService(ctx);
  const now = new Date();
  // Only the chosen queue is read. The ready-made queues on screen are counted here, each on its
  // own; the counts of the queues people made follow in a request of their own.
  const options = {
    period,
    timeZone: ctx.timeZone ?? "UTC",
    ...(sort ? { sort } : {}),
    shown: [
      ...activityQueueIds,
      ...rows
        .filter((row) => !isQueueHidden(preferences.hiddenQueues, view.id, row.id))
        .map((row) => row.id)
        .filter(isQueueId),
    ],
  };
  const chosen = rows.find((row) => row.id === selected)?.made;
  const [ready, made, ownerNames, jobs, access] = await Promise.all([
    chosen || !isQueueId(selected)
      ? loadQueueCounts(service, history, now, options).then((counts) => ({
          counts,
          opened: undefined,
        }))
      : loadWorkqueue(service, history, selected, page, now, options),
    chosen ? loadMadeQueue(service, await queueModuleGate(ctx), chosen, page, sort) : undefined,
    userNameMap(ctx),
    getBlueprintRunner().waiting(ctx),
    getAccessSnapshot(ctx),
  ]);
  const showWelcome = !(await hasSeenWorkQueueWelcome(user.id));
  const t = await getUiTranslations();
  return (
    <>
      <PageTitle title={t("shell.workqueue")} />
      <ApiProvider key={orgSlug} orgSlug={orgSlug}>
        <Workqueue
          orgSlug={orgSlug}
          user={{
            id: user.id,
            name: user.name,
            role: ctx.role === "admin" ? t("app.roles.administrator") : t("app.roles.member"),
          }}
          managesUsers={OFFERS_USER_CHOICE && access.managesRoles === true}
          accessDenied={ready.opened === null}
          queues={ready.opened ? [ready.opened] : []}
          counts={ready.counts}
          blueprintCount={jobs.length}
          made={made}
          ownerNames={Object.fromEntries(ownerNames)}
          layout={{
            view: readableQueueView(view),
            views: views.map(readableQueueView),
            preferences,
            ...(missing ? { missing } : {}),
          }}
          sort={sort}
          page={page}
          period={period}
          queue={selected}
          showWelcome={showWelcome}
          onWelcomeDismissed={dismissWorkQueueWelcome}
        />
      </ApiProvider>
    </>
  );
}
