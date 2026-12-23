"use client";

import { formatDateTime } from "@crm/core/format";
import type { ModuleMetadata, RecordData } from "@crm/core/records";
import {
  isLockable,
  LOCK_ACTIONS,
  LOCK_FIELD,
  type LockAction,
  MAX_LOCK_REASON,
  type RecordLockInfo,
} from "@crm/core/records/locking";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { useCriteriaText } from "@/components/records/criteria/criteria-text";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TextArea } from "@/components/ui/text-area";
import { toast } from "@/components/ui/toast";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { changeRecordLock, fetchRecordLock } from "./api";

export interface RecordLockState {
  info: RecordLockInfo | null;
  locked: boolean;
  /** Whether the lock forbids the reader this action. */
  forbids: (action: LockAction) => boolean;
  /** Whether the lock keeps the reader from changing this field. */
  holds: (field: string) => boolean;
}

/**
 * The lock of an open record. Until its details are here, or when they cannot be read, a locked
 * record offers nothing that its lock might forbid; the server decides in any case.
 */
export function useRecordLock(
  orgSlug: string | null | undefined,
  module: Pick<ModuleMetadata, "apiName" | "fields"> | undefined,
  record: RecordData | undefined,
): RecordLockState {
  const locked = record?.fields[LOCK_FIELD] === true;
  const enabled = Boolean(orgSlug && record && module && isLockable(module.fields));
  const { data } = useQuery({
    // A change of the record can lock it, free it or bring it under another rule.
    queryKey: [
      "record-lock",
      orgSlug,
      module?.apiName,
      record?.id,
      locked,
      record?.fields.Modified_Time ?? null,
    ],
    queryFn: () => fetchRecordLock(orgSlug ?? "", module?.apiName ?? "", record?.id ?? ""),
    enabled,
    retry: false,
    // The same record a moment ago; the details of another one are not its own.
    placeholderData: (previous, query) =>
      query?.queryKey[3] === record?.id ? previous : undefined,
  });
  const info = enabled && data && (data.lock !== null) === locked ? data : null;
  const restricted: readonly LockAction[] = locked
    ? (info?.lock?.restrictedActions ?? LOCK_ACTIONS)
    : [];
  const forbids = (action: LockAction) => restricted.includes(action);
  return {
    info,
    locked,
    forbids,
    holds: (field) =>
      field === "Owner"
        ? forbids("change_owner")
        : field === "Tag"
          ? forbids("tags")
          : forbids("edit") && !info?.lock?.editableFields.includes(field),
  };
}

function useLockText() {
  const t = useUiTranslations();
  return (key: string) => t(`recordUi.lock.${key}` as MessageKey);
}

/** Changes the lock and has the page read the record again; rejects when that fails. */
function useChangeLock(orgSlug: string, module: string, recordId: string, onChanged: () => void) {
  const text = useLockText();
  const queries = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function change(reason: string | null): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      await changeRecordLock(orgSlug, module, recordId, reason);
      toast({ variant: "success", title: text(reason === null ? "unlockedDone" : "lockedDone") });
      // The lists show the lock, the process and the timeline follow it.
      void queries.invalidateQueries();
      onChanged();
    } catch (error) {
      setProblem((error instanceof Error && error.message) || text("failed"));
      // A dialog stays open for another try.
      throw error;
    } finally {
      setBusy(false);
    }
  }
  return { change, busy, problem, clear: () => setProblem(null) };
}

interface LockTarget {
  orgSlug: string;
  module: string;
  recordId: string;
  onChanged: () => void;
}

/** Asks why the record is locked, as everybody who opens it will read. */
export function LockRecordDialog({ onClose, ...target }: LockTarget & { onClose: () => void }) {
  const t = useUiTranslations();
  const text = useLockText();
  const [reason, setReason] = useState("");
  const { change, busy, problem } = useChangeLock(
    target.orgSlug,
    target.module,
    target.recordId,
    target.onChanged,
  );
  return (
    <ConfirmDialog
      isOpen
      title={text("lockTitle")}
      details={
        <div className="mb-(--size-confirm-dialog-message-actions-gap)">
          <TextArea
            label={text("reason")}
            value={reason}
            onChange={setReason}
            maxLength={MAX_LOCK_REASON}
            isRequired
          />
        </div>
      }
      confirmLabel={text("lock")}
      cancelLabel={t("common.actions.cancel")}
      busy={busy}
      errorMessage={problem}
      onConfirm={() => change(reason)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    />
  );
}

/** The bar on top of a locked record: why, by whom, and the way out of it. */
export function RecordLockNotice({
  lock,
  metadata,
  userNames,
  ...target
}: LockTarget & {
  lock: NonNullable<RecordLockInfo["lock"]>;
  metadata: ModuleMetadata;
  userNames: Readonly<Record<string, string>>;
}) {
  const t = useUiTranslations();
  const text = useLockText();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const criteriaText = useCriteriaText(target.module, metadata.fields, userNames);
  const [open, setOpen] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const { change, busy, problem, clear } = useChangeLock(
    target.orgSlug,
    target.module,
    target.recordId,
    target.onChanged,
  );
  const labels = lock.editableFields.flatMap((name) => {
    const field = metadata.fields.find(({ apiName }) => apiName === name);
    return field ? [display.getFieldLabel(target.module, field)] : [];
  });
  return (
    <div className="mb-3" data-testid="record-lock-notice">
      <Alert variant="warning" title={text("locked")}>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" aria-expanded={open} onPress={() => setOpen(!open)}>
            {text("details")}
          </Button>
          {lock.canUnlock ? (
            <Button variant="ghost" size="sm" onPress={() => setUnlocking(true)}>
              {text("unlock")}
            </Button>
          ) : null}
        </div>
        {open ? (
          <dl className="mt-2 space-y-1 text-sm">
            {lock.source === "legacy" ? <Detail>{text("legacy")}</Detail> : null}
            {lock.reason ? <Detail name={text("reason")}>{lock.reason}</Detail> : null}
            {lock.rule ? <Detail name={text("rule")}>{lock.rule.name}</Detail> : null}
            {lock.rule?.criteria ? (
              <Detail name={text("criteria")}>
                {criteriaText(lock.rule.criteria).map((line) => (
                  <span key={line} className="block">
                    {line}
                  </span>
                ))}
              </Detail>
            ) : null}
            {lock.by ? <Detail name={text("lockedBy")}>{userNames[lock.by] ?? "—"}</Detail> : null}
            {lock.time ? (
              <Detail name={text("lockedOn")}>{formatDateTime(lock.time, format)}</Detail>
            ) : null}
            <Detail name={text("restricted")}>
              {lock.restrictedActions
                .map((action) => t(`settings.locking.actions.${action}` as MessageKey))
                .join(", ") || text("none")}
            </Detail>
            {lock.restrictedActions.includes("edit") ? (
              <Detail name={text("editableFields")}>{labels.join(", ") || text("none")}</Detail>
            ) : null}
            {lock.source === "rule" ? <Detail>{text("ruleEnds")}</Detail> : null}
          </dl>
        ) : null}
      </Alert>
      <ConfirmDialog
        isOpen={unlocking}
        title={text("unlockTitle")}
        message={text("unlockMessage")}
        confirmLabel={text("unlock")}
        cancelLabel={t("common.actions.cancel")}
        busy={busy}
        errorMessage={problem}
        onConfirm={() => change(null)}
        onOpenChange={(next) => {
          setUnlocking(next);
          clear();
        }}
      />
    </div>
  );
}

function Detail({ name, children }: { name?: string; children: ReactNode }) {
  if (!name) return <div>{children}</div>;
  return (
    <div className="flex gap-2">
      <dt className="shrink-0 font-semibold">{name}:</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}
