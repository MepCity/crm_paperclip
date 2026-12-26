"use client";

import type { ModuleMetadata, RecordData, RecordInput } from "@crm/core/records";
import { projectFrom } from "@crm/core/records/project-templates";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";
import { useRecordConflict } from "@/components/records/conflict/use-record-conflict";
import { useDealTeam } from "@/components/records/deal-team/use-deal-team";
import { contactRolesOfDeal } from "@/components/records/detail/contact-roles-card-body";
import {
  RecordDetailScreen,
  type RecordDetailScreenProps,
  type RecordDetailSlotsContext,
} from "@/components/records/detail/record-detail-screen";
import { StageChangeDialog } from "@/components/records/detail/stage-bar";
import type { StageChangeFormValues } from "@/components/records/detail/stage-bar/types";
import { useRecordCount, useUpdateRecord } from "@/lib/api/client/hooks";
import { useOrgSlug } from "@/lib/api/client/provider";
import { countQueriesPrefix, listQueriesPrefix } from "@/lib/api/client/query-keys";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { currencySymbol } from "@/lib/records/record-format";
import { useParentActivityBadges } from "@/lib/records/use-parent-activities";
import { useCrmTranslate, useLocalizedDefinition } from "../leads/crm-i18n";
import { CreateProjectDialog } from "../projects/template-dialogs";
import { DealsContactPersonSummary } from "./deals-contact-person-summary";
import { dealsDetailTexts } from "./deals-detail-texts";
import { DealsNextActionSummary } from "./deals-next-action-summary";
import {
  openCaseCreateWithDeal,
  openInvoiceCreateWithDeal,
  openQuoteCreateWithDeal,
  openSalesOrderCreateWithDeal,
} from "./deals-record-create";
import { createDealsRelatedLists } from "./deals-related-lists";
import { DealsSalesSummary } from "./deals-sales-summary";
import { DealsStageOverview } from "./deals-stage-overview";
import {
  buildStageBarStages,
  buildStageChangeInitialValues,
  isClosedStageKind,
  mapStageChangeError,
  readStageValue,
  reasonForLossPicklist,
  stageChangeToRecordInput,
  stageFieldDefinition,
  stageOptionKind,
} from "./deals-stage-utils";

export type DealRecordScreenProps = Omit<
  RecordDetailScreenProps,
  "buildRelatedLists" | "buildDetailSlots" | "saveRecord"
>;

function useDealStageHistoryCount(dealId: string) {
  return useRecordCount("DealHistory", {
    viewId: "all-deal-history",
    filters: { field: "Potential_Name", comparator: "equal", value: dealId },
  });
}

function useContactRolesCount(dealId: string) {
  return useRecordCount("Contact_Roles", {
    viewId: "all-contact-roles",
    filters: contactRolesOfDeal(dealId),
  });
}

export function DealRecordScreen({
  definition,
  recordId,
  orgSlug,
  ...props
}: DealRecordScreenProps) {
  const router = useRouter();
  const t = useCrmTranslate();
  const localized = useLocalizedDefinition(definition, dealsDetailTexts);
  const queryClient = useQueryClient();
  const orgFormat = useFormat();
  const resolvedOrgSlug = useOrgSlug();
  const historyCount = useDealStageHistoryCount(recordId);
  const contactRolesCount = useContactRolesCount(recordId);
  const hasTeam = Boolean(useDealTeam(recordId).data);
  const updateRecord = useUpdateRecord("Deals");
  const { save, dialog } = useRecordConflict();

  const moduleRef = useRef<ModuleMetadata | null>(null);
  const recordRef = useRef<RecordData | null>(null);
  const beforeSaveRef = useRef<RecordDetailSlotsContext["beforeSave"] | undefined>(undefined);

  const verifySeen = useRef<RecordInput>({});
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyValues, setVerifyValues] = useState<StageChangeFormValues | null>(null);
  const [projectOf, setProjectOf] = useState<RecordData | null>(null);
  const [verifyLost, setVerifyLost] = useState(false);

  const activityBadges = useParentActivityBadges("Deals", recordId);
  const badges = useMemo(
    () => ({
      stageHistory: historyCount.data ?? 0,
      contactRoles: contactRolesCount.data ?? 0,
      ...activityBadges,
    }),
    [historyCount.data, contactRolesCount.data, activityBadges],
  );

  const buildRelatedLists = useCallback(
    (record: RecordData) =>
      createDealsRelatedLists({
        t,
        badges,
        dealTeam: hasTeam,
        handlers: {
          onCasesNew: () => openCaseCreateWithDeal(orgSlug, record, (path) => router.push(path)),
          onQuotesNew: () => openQuoteCreateWithDeal(orgSlug, record, (path) => router.push(path)),
          onSalesOrdersNew: () =>
            openSalesOrderCreateWithDeal(orgSlug, record, (path) => router.push(path)),
          onInvoicesNew: () =>
            openInvoiceCreateWithDeal(orgSlug, record, (path) => router.push(path)),
          onProjectsNew: () => setProjectOf(record),
        },
      }),
    [badges, hasTeam, orgSlug, router, t],
  );

  const invalidateHistory = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: countQueriesPrefix(resolvedOrgSlug, "DealHistory"),
    });
    void queryClient.invalidateQueries({
      queryKey: listQueriesPrefix(resolvedOrgSlug, "DealHistory"),
    });
  }, [queryClient, resolvedOrgSlug]);

  const persistDeal = useCallback(
    async (input: RecordInput, baseline: RecordInput) => {
      const saved = await save(input, baseline, moduleRef.current?.fields ?? [], (changes, seen) =>
        updateRecord.mutateAsync({ id: recordId, input: changes, seen }),
      );
      if (!saved) return false as const;
      invalidateHistory();
    },
    [invalidateHistory, recordId, save, updateRecord],
  );

  const saveRecord = useCallback(
    async (input: RecordInput, baseline: RecordInput) => {
      const module = moduleRef.current;
      const record = recordRef.current;
      if (!module || !record) return persistDeal(input, baseline);
      const fromVerifyDialog =
        Object.hasOwn(input, "Amount") ||
        Object.hasOwn(input, "Closing_Date") ||
        Object.hasOwn(input, "Reason_For_Loss__s");
      if (!fromVerifyDialog && typeof input.Stage === "string" && Object.hasOwn(input, "Stage")) {
        const next = input.Stage;
        const current = readStageValue(record);
        const kind = stageOptionKind(module, next);
        if (next !== current && isClosedStageKind(kind)) {
          const initial = buildStageChangeInitialValues(record);
          verifySeen.current = { ...record.fields, ...baseline };
          setVerifyValues({
            ...initial,
            stage: next,
            amount: typeof input.Amount === "number" ? input.Amount : initial.amount,
            closingDate:
              typeof input.Closing_Date === "string" ? input.Closing_Date : initial.closingDate,
            reasonForLoss:
              typeof input.Reason_For_Loss__s === "string"
                ? input.Reason_For_Loss__s
                : initial.reasonForLoss,
          });
          setVerifyLost(kind === "lost");
          setVerifyOpen(true);
          return;
        }
      }
      return persistDeal(input, baseline);
    },
    [persistDeal],
  );

  const buildDetailSlots = useCallback(
    ({ module, record, orgSlug: slotOrgSlug, canChange, beforeSave }: RecordDetailSlotsContext) => {
      const stageField = stageFieldDefinition(module);
      moduleRef.current = module;
      recordRef.current = record;
      beforeSaveRef.current = beforeSave;
      return {
        overviewPrefix: stageField ? (
          <DealsStageOverview
            module={module}
            record={record}
            saveRecord={async (input, baseline) => {
              await beforeSave(input);
              return saveRecord(input, baseline);
            }}
            isSaving={updateRecord.isPending}
            readOnly={!canChange(stageField)}
          />
        ) : null,
        contactSummary: (
          <>
            <DealsContactPersonSummary
              dealRecord={record}
              contactRecordPath={(id) => moduleRecordPath(slotOrgSlug, "Contacts", id)}
              accountRecordPath={(id) => moduleRecordPath(slotOrgSlug, "Accounts", id)}
            />
            <DealsNextActionSummary
              dealId={record.id}
              recordPath={(module, id) => moduleRecordPath(slotOrgSlug, module, id)}
            />
          </>
        ),
        relatedRailAfterFooter: <DealsSalesSummary record={record} />,
      };
    },
    [saveRecord, updateRecord.isPending],
  );

  const verifyModule = moduleRef.current;
  const verifyStages = verifyModule ? buildStageBarStages(verifyModule) : [];

  return (
    <>
      {dialog}
      {verifyOpen && verifyValues && verifyModule ? (
        <StageChangeDialog
          isOpen
          onOpenChange={(open) => {
            if (!open) {
              setVerifyOpen(false);
              setVerifyValues(null);
            }
          }}
          stages={verifyStages}
          initialValues={verifyValues}
          reasonForLossOptions={reasonForLossPicklist(verifyModule)}
          showReasonForLoss={verifyLost}
          onSubmit={async (values) => {
            try {
              const input = stageChangeToRecordInput(values, verifyModule);
              await beforeSaveRef.current?.(input);
              if ((await persistDeal(input, verifySeen.current)) === false) return false;
            } catch (error) {
              throw mapStageChangeError(error);
            }
            setVerifyOpen(false);
            setVerifyValues(null);
          }}
          isPending={updateRecord.isPending}
          currencyPrefix={currencySymbol(orgFormat, recordRef.current?.fields)}
        />
      ) : null}
      {projectOf ? (
        <CreateProjectDialog
          initial={projectFrom("Deals", projectOf)}
          onClose={() => setProjectOf(null)}
        />
      ) : null}
      <RecordDetailScreen
        {...props}
        orgSlug={orgSlug}
        recordId={recordId}
        definition={localized}
        buildRelatedLists={buildRelatedLists}
        buildDetailSlots={buildDetailSlots}
        saveRecord={saveRecord}
      />
    </>
  );
}
