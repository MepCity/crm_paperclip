"use client";

import { formatDate } from "@crm/core/format";
import type { ModuleMetadata, RecordData, RecordInput } from "@crm/core/records";
import { useMemo, useState } from "react";
import type { EditorSave } from "@/components/records/conflict/use-record-conflict";
import {
  StageBar,
  type StageBarLabels,
  StageChangeDialog,
} from "@/components/records/detail/stage-bar";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { currencySymbol } from "@/lib/records/record-format";
import {
  buildStageBarStages,
  buildStageChangeInitialValues,
  isClosedStageKind,
  mapStageChangeError,
  moduleForDeal,
  readStageValue,
  reasonForLossPicklist,
  stageChangeToRecordInput,
  stageOptionKind,
} from "./deals-stage-utils";

function stageBarLabels(t: ReturnType<typeof useUiTranslations>): StageBarLabels {
  return {
    bar: t("crm.deals.stageBar.bar"),
    startPrefix: t("records.chrome.start"),
    closingPrefix: t("records.chrome.closing"),
    scrollPrevious: t("crm.leads.statusRibbon.scrollPrevious"),
    scrollNext: t("crm.leads.statusRibbon.scrollNext"),
    wonMenu: t("crm.deals.stageBar.wonMenu"),
    lostMenu: t("crm.deals.stageBar.lostMenu"),
    search: t("crm.deals.stageBar.search"),
    searchPlaceholder: t("crm.leads.statusRibbon.searchPlaceholder"),
    empty: t("crm.deals.stageBar.empty"),
    currentStageMarker: t("crm.deals.stageBar.currentStage"),
  };
}

export interface DealsStageOverviewProps {
  module: ModuleMetadata;
  record: RecordData;
  saveRecord: (input: RecordInput, seen: RecordInput) => EditorSave;
  isSaving?: boolean;
  /** The viewer may not change the stage (record access, field access, a lock or an approval). */
  readOnly?: boolean;
}

export function DealsStageOverview({
  module: everyStage,
  record,
  saveRecord,
  isSaving = false,
  readOnly = false,
}: DealsStageOverviewProps) {
  const t = useUiTranslations();
  const orgFormat = useFormat();
  const module = useMemo(() => moduleForDeal(everyStage, record), [everyStage, record]);
  const stages = useMemo(() => buildStageBarStages(module), [module]);
  const currentStage = readStageValue(record);
  const [verifyRecord, setVerifyRecord] = useState<RecordData | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [pendingStage, setPendingStage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const startDate = useMemo(() => {
    const created = record.fields.Created_Time;
    if (typeof created !== "string" || !created) return "—";
    return formatDate(created, orgFormat);
  }, [record.fields.Created_Time, orgFormat]);

  const closingDate = useMemo(() => {
    const closing = record.fields.Closing_Date;
    if (typeof closing !== "string" || !closing) return "—";
    return formatDate(closing, orgFormat);
  }, [record.fields.Closing_Date, orgFormat]);

  const dialogInitial = useMemo(() => {
    const base = buildStageChangeInitialValues(verifyRecord ?? record);
    if (pendingStage) base.stage = pendingStage;
    return base;
  }, [pendingStage, record, verifyRecord]);

  const showReasonForLoss =
    pendingStage !== null && stageOptionKind(module, pendingStage) === "lost";

  async function applyStage(stageValue: string) {
    const kind = stageOptionKind(module, stageValue);
    if (isClosedStageKind(kind)) {
      setVerifyRecord(record);
      setPendingStage(stageValue);
      setDialogOpen(true);
      return;
    }
    setErrorMessage(null);
    try {
      await saveRecord({ Stage: stageValue }, record.fields);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : t("crm.deals.updateFailedMessage"));
    }
  }

  async function submitDialog(values: typeof dialogInitial) {
    setErrorMessage(null);
    try {
      const saved = await saveRecord(
        stageChangeToRecordInput(values, module),
        (verifyRecord ?? record).fields,
      );
      return saved === false ? false : undefined;
    } catch (error) {
      throw mapStageChangeError(error);
    }
  }

  const currencyPrefix = currencySymbol(orgFormat, record.fields);
  // The reasons follow the stage the deal is about to have.
  const reasons = useMemo(() => {
    const fields = { ...record.fields, ...(pendingStage ? { Stage: pendingStage } : {}) };
    return reasonForLossPicklist(moduleForDeal(everyStage, { ...record, fields }));
  }, [everyStage, pendingStage, record]);

  return (
    <div className="mx-3 mb-3 flex flex-col gap-2" data-deals-stage-overview>
      <StageBar
        stages={stages}
        currentStageValue={currentStage}
        startDate={startDate}
        closingDate={closingDate}
        labels={stageBarLabels(t)}
        onSelectStage={(value) => void applyStage(value)}
        isDisabled={isSaving || readOnly}
      />
      {errorMessage ? (
        <p className="text-sm text-danger px-1" role="alert">
          {errorMessage}
        </p>
      ) : null}
      <StageChangeDialog
        isOpen={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) {
            setPendingStage(null);
            setVerifyRecord(null);
          }
        }}
        stages={stages}
        initialValues={dialogInitial}
        reasonForLossOptions={reasons}
        showReasonForLoss={showReasonForLoss && stageOptionKind(module, pendingStage) === "lost"}
        onSubmit={submitDialog}
        isPending={isSaving}
        currencyPrefix={currencyPrefix}
      />
    </div>
  );
}
