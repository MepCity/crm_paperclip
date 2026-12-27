import { closedModules } from "@crm/core/access";
import {
  apiDailyCreditLimit,
  readApiCredits,
  readApiUsage,
  readApiUsageNotices,
  USAGE_DAYS,
} from "@crm/core/api-usage";
import { REPORT_MODULES } from "@crm/core/definitions/report-relations";
import { madeModuleNames } from "@crm/core/records/made";
import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { apiCatalog } from "@/modules/developer/api-catalog";
import { ApiScreen } from "@/modules/developer/api-screen";
import { apiTabs } from "@/modules/developer/api-tabs";

export const generateMetadata = titleMetadata("shell.settings");

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default async function ApiPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ orgSlug }, asked] = await Promise.all([params, searchParams]);
  const ctx = await requireFunctionOrg(orgSlug);
  const closed = await closedModules(ctx);
  const modules = ([...REPORT_MODULES, ...(await madeModuleNames(ctx))] as string[]).filter(
    (name) => !closed.has(name),
  );
  const tab = apiTabs.find((id) => id === one(asked.tab)) ?? "usage";
  const span = one(asked.span) === "week" ? "week" : "day";
  const module = modules.find((name) => name === one(asked.module)) ?? "";
  const [usage, credits, notices, users, projection] = await Promise.all([
    tab === "usage" ? readApiUsage(ctx, span === "week" ? USAGE_DAYS * 24 : 24) : null,
    tab === "credits" ? readApiCredits(ctx) : null,
    tab === "usage" ? readApiUsageNotices(ctx) : null,
    tab === "usage" ? loadUsers(ctx) : [],
    tab === "names" && module ? getRecordService(ctx).getModuleProjection(module) : null,
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ApiScreen
        orgSlug={orgSlug}
        tab={tab}
        span={span}
        usage={usage}
        credits={credits}
        dailyCreditLimit={tab === "usage" ? apiDailyCreditLimit() : null}
        notices={notices ? { settings: notices, userId: ctx.userId } : null}
        days={USAGE_DAYS}
        users={users}
        modules={modules}
        module={module}
        fields={projection?.fields ?? []}
        fieldRevision={projection?.revision}
        calls={apiCatalog}
      />
    </>
  );
}
