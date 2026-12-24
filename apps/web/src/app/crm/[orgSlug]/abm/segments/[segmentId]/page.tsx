import { userNameMap } from "@crm/core";
import { isAppError } from "@crm/core/errors";
import { TECHNIQUES } from "@crm/core/records/abm";
import type { MemberQuery } from "@crm/core/records/abm-service";
import { notFound, redirect } from "next/navigation";
import { AccessDenied } from "@/components/shell/access-denied";
import { PageTitle } from "@/components/shell/page-title";
import { getUiTranslations } from "@/i18n/request";
import { openAbm } from "@/lib/access/abm-page";
import { titleMetadata } from "@/lib/page-language";
import { getRecordService } from "@/lib/records";
import { AbmSegmentScreen } from "@/modules/abm/segment-screen";

export const generateMetadata = titleMetadata("abm.title");

export default async function AbmSegmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; segmentId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, segmentId } = await params;
  const asked = await searchParams;
  const text = (name: string) => (typeof asked[name] === "string" ? asked[name] : "");
  const { ctx, service, rights } = await openAbm(orgSlug);
  if (!rights.view) return <AccessDenied />;
  // Without a running programme there are no members to show.
  if (!(await service.settings())?.active) redirect(`/crm/${orgSlug}/abm`);
  const page = Number(text("page"));
  const query: MemberQuery = {
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
    search: text("search").trim().slice(0, 100),
    labels: Object.fromEntries(
      TECHNIQUES.flatMap((name) => (text(name) ? [[name, text(name)]] : [])),
    ),
  };
  const found = await service
    .segmentPage(segmentId, getRecordService(ctx), query)
    .catch((error: unknown) => {
      if (isAppError(error) && error.code === "not_found") notFound();
      throw error;
    });
  const [names, t] = await Promise.all([userNameMap(ctx), getUiTranslations()]);
  const tab = text("tab");
  return (
    <>
      <PageTitle title={t("abm.title")} />
      <AbmSegmentScreen
        orgSlug={orgSlug}
        page={found}
        query={query}
        tab={tab === "accounts" || tab === "distribution" ? tab : "home"}
        rights={rights}
        ownerNames={Object.fromEntries(
          found.members.flatMap(({ owner }) =>
            owner ? [[owner, names.get(owner) ?? ""] as const] : [],
          ),
        )}
      />
    </>
  );
}
