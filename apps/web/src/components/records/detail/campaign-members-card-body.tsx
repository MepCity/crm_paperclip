"use client";

import type {
  Criteria,
  FieldValue,
  ModuleApiName,
  ModuleRecordReference,
  RecordData,
} from "@crm/core/records";
import { isRestrictedId } from "@crm/core/records/restricted";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useReportListedCount } from "@/components/records/detail/related-counts";
import {
  RelatedListPager,
  useRelatedListPageSize,
} from "@/components/records/detail/related-list-pager";
import { RelatedRecordsListError } from "@/components/records/detail/related-records-list-error";
import { MailAddress } from "@/components/records/masked-values";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useRecordLabel } from "@/i18n/record-labels";
import { useRecordList, useRecordsByIds } from "@/lib/api/client/hooks";
import { useValueText } from "@/lib/api/client/value-text";
import { UiText } from "@/lib/records/ui-text";
import { openActivityCreate } from "@/modules/activity-add-new";

import { PrintedRelatedHeading } from "./printed-related-heading";
import { RelatedSortProblem, useRelatedListSort } from "./related-list-sort";
import { RelatedPathHeader } from "./related-path-header";

export interface CampaignMembersCardBodyProps {
  campaignRecord: RecordData;
  memberKind: "Lead" | "Contact";
  recordPath: (module: ModuleApiName, id: string) => string;
  orgSlug?: string;
}

function reference(value: FieldValue | undefined): ModuleRecordReference | null {
  return typeof value === "object" && value !== null && "id" in value && "module" in value
    ? (value as ModuleRecordReference)
    : null;
}

function text(value: FieldValue | undefined): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function CampaignMembersCardBody({
  campaignRecord,
  memberKind,
  recordPath,
  orgSlug = "",
}: CampaignMembersCardBodyProps) {
  const t = useUiTranslations();
  const valueText = useValueText("Campaign_Members");
  const recordLabel = useRecordLabel();
  const router = useRouter();
  const [page, setPage] = useState(1);
  const perPage = useRelatedListPageSize();
  const filter = useMemo<Criteria>(
    () => ({
      groupOperator: "and",
      group: [
        { field: "Campaign", comparator: "equal", value: campaignRecord.id },
        // Leads and contacts share the list, so a page must hold only this card's kind.
        { field: memberKind, comparator: "is_not_empty", value: null },
      ],
    }),
    [campaignRecord.id, memberKind],
  );

  const order = useRelatedListSort("Campaign_Members", () => setPage(1));
  const membersQuery = useRecordList(
    "Campaign_Members",
    {
      ...{ viewId: "all-campaign-members", page, perPage, filters: filter },
      ...(order.sort ? { sort: order.sort } : {}),
    },
    { enabled: Boolean(campaignRecord.id) },
  );
  order.check(membersQuery.error);

  const targetField = memberKind;
  const targetModule: ModuleApiName = memberKind === "Lead" ? "Leads" : "Contacts";

  const matchingMemberRows = useMemo(() => {
    return (membersQuery.data?.records ?? []).filter((row) => {
      const refVal = reference(row.fields[targetField]);
      return refVal !== null && Boolean(refVal.id);
    });
  }, [membersQuery.data?.records, targetField]);

  const targets = useRecordsByIds(
    targetModule,
    matchingMemberRows.flatMap((row) => reference(row.fields[targetField])?.id ?? []),
  );
  useReportListedCount(page, membersQuery, targets);

  if (membersQuery.isLoading || targets.isLoading) {
    return (
      <div data-part="empty" className="py-8 text-center text-md text-text-empty">
        <UiText k="records.utilities.loading" />
      </div>
    );
  }

  if (membersQuery.isError || targets.isError) {
    return <RelatedRecordsListError />;
  }

  if (matchingMemberRows.length === 0 && page === 1) {
    return (
      <div data-part="empty" className="py-8 text-center text-md text-text-empty">
        {recordLabel("No records found")}
      </div>
    );
  }

  const columns = [
    [memberKind === "Lead" ? "recordUi.detail.leadName" : "records.print.contactName", memberKind],
    ["records.utilities.memberStatus", "Member_Status"],
    ["recordUi.common.email", `${memberKind}.Email`],
    ["recordUi.common.phone", `${memberKind}.Phone`],
  ] as const;

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-md">
        <thead>
          <PrintedRelatedHeading columns={4} />
          <tr className="border-b border-panel-border text-left text-text-muted">
            {columns.map(([key, path]) => (
              <RelatedPathHeader
                key={path}
                module="Campaign_Members"
                path={path}
                label={t(key)}
                order={order}
                className="px-2 py-2 font-semibold"
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {matchingMemberRows.map((row) => {
            const memberRef = reference(row.fields[targetField]);
            if (!memberRef) return null;
            const targetRecord = targets.byId.get(memberRef.id);
            const memberName =
              text(targetRecord?.fields.Full_Name) ||
              [text(targetRecord?.fields.First_Name), text(targetRecord?.fields.Last_Name)]
                .filter(Boolean)
                .join(" ") ||
              text(targetRecord?.fields.Last_Name) ||
              memberRef.name ||
              memberRef.id;

            const memberStatus = valueText("Member_Status", row.fields.Member_Status) || null;
            const email = text(targetRecord?.fields.Email);
            const phone = text(targetRecord?.fields.Phone);

            return (
              <tr key={row.id} className="border-b border-panel-border last:border-b-0">
                <td className="px-2 py-2">
                  {isRestrictedId(memberRef.id) ? (
                    memberRef.name
                  ) : (
                    <Link
                      href={recordPath(targetModule, memberRef.id)}
                      variant="body"
                      className="text-primary hover:underline"
                    >
                      {memberName}
                    </Link>
                  )}
                </td>
                <td className="px-2 py-2 text-text">{memberStatus ?? "—"}</td>
                <td className="px-2 py-2">
                  {email ? (
                    <MailAddress address={email} className="text-primary hover:underline" />
                  ) : (
                    <span className="text-text-muted">—</span>
                  )}
                </td>
                <td className="px-2 py-2 text-text">
                  {phone ? (
                    <span className="inline-flex items-center gap-1">
                      <span>{phone}</span>
                      <Button
                        variant="icon"
                        size="compact"
                        aria-label={t("recordUi.common.call")}
                        onPress={() =>
                          targetRecord &&
                          openActivityCreate(
                            orgSlug,
                            "Calls",
                            targetModule,
                            targetRecord,
                            (path) => router.push(path),
                            recordPath("Campaigns", campaignRecord.id),
                          )
                        }
                      >
                        <Icons.phone aria-hidden className="size-3.5" />
                      </Button>
                    </span>
                  ) : (
                    <span className="text-text-muted">—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <RelatedSortProblem order={order} />
      <RelatedListPager
        page={page}
        loading={membersQuery.isPlaceholderData}
        count={matchingMemberRows.length}
        moreRecords={membersQuery.data?.moreRecords}
        onPageChange={setPage}
      />
    </div>
  );
}
