"use client";

import type { FieldDefinition } from "@crm/core/records";
import type { ReactNode } from "react";
import { useId } from "react";
import { Dialog as AriaDialog, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { DEDUP_MAX_FIELDS } from "./dedup-config";

/**
 * Centered card shell shared by the deduplication dialogs, with the same surface, radius and
 * shadow tokens the confirmation dialog uses.
 */
function DedupModal({
  labelledBy,
  widthClassName,
  bodyClassName = "p-6",
  children,
}: {
  labelledBy: string;
  widthClassName: string;
  /** Dialog padding; the conflict notice paints its own full-bleed title row. */
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <ModalOverlay
      isOpen
      isDismissable={false}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal
        className={`${widthClassName} max-w-full overflow-hidden rounded-(--radius-create-menu) bg-surface shadow-lg outline-none`}
      >
        <AriaDialog aria-labelledby={labelledBy} className={`${bodyClassName} outline-none`}>
          {children}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}

export interface DedupFieldDialogProps {
  pluralLabel: string;
  panelFields: readonly FieldDefinition[];
  selected: readonly string[];
  onToggle: (apiName: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

export function DedupFieldDialog({
  pluralLabel,
  panelFields,
  selected,
  onToggle,
  onSubmit,
  onCancel,
}: DedupFieldDialogProps) {
  const t = useUiTranslations();
  const titleId = useId();
  const limitReached = selected.length >= DEDUP_MAX_FIELDS;
  return (
    <DedupModal labelledBy={titleId} widthClassName="w-[34rem]">
      <div data-dedup-field-dialog>
        <h2 id={titleId} className="mb-2 text-2xl font-bold text-text-strong">
          {t("records.kanban.selectField")}
        </h2>
        <p className="mb-5 text-md text-confirm-dialog-body">
          {t("recordTools.dedup.panelMessage", { plural: pluralLabel })}{" "}
          <strong className="font-semibold text-text-strong">
            {t("recordTools.dedup.maxFields", { max: DEDUP_MAX_FIELDS })}
          </strong>
        </p>
        <ul className="mb-6 flex max-h-64 flex-col gap-4 overflow-auto">
          {panelFields.map((field) => (
            <li key={field.apiName}>
              <Checkbox
                label={field.label}
                isSelected={selected.includes(field.apiName)}
                isDisabled={limitReached && !selected.includes(field.apiName)}
                onChange={() => onToggle(field.apiName)}
              />
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-(--size-confirm-dialog-actions-gap)">
          <Button
            variant="primary"
            size="record"
            isDisabled={selected.length === 0}
            onPress={onSubmit}
          >
            {t("recordTools.dedup.findAndMerge")}
          </Button>
          <Button variant="secondary" size="record" onPress={onCancel}>
            {t("common.actions.cancel")}
          </Button>
        </div>
      </div>
    </DedupModal>
  );
}

export interface DedupConfirmDialogProps {
  pluralLabel: string;
  onCancel: () => void;
  onProceed: () => void;
}

export function DedupConfirmDialog({ pluralLabel, onCancel, onProceed }: DedupConfirmDialogProps) {
  const t = useUiTranslations();
  const titleId = useId();
  return (
    <DedupModal labelledBy={titleId} widthClassName="w-[30rem]">
      <div data-dedup-confirm-dialog>
        <h2 id={titleId} className="mb-3 text-2xl font-bold text-text-strong">
          {t("recordTools.dedup.title", { plural: pluralLabel })}
        </h2>
        <p className="mb-4 text-md text-confirm-dialog-body">
          {t("recordTools.dedup.confirmMessage", { plural: pluralLabel })}
        </p>
        <ul className="mb-4 flex list-disc flex-col gap-3 pl-5 text-md text-confirm-dialog-body marker:text-text-muted">
          <li>
            <p className="font-semibold text-text-strong">
              {t("recordTools.dedup.autoMergeTitle")}
            </p>
            <p>{t("recordTools.dedup.autoMergeBody")}</p>
          </li>
          <li>
            <p className="font-semibold text-text-strong">{t("recordTools.dedup.resolveTitle")}</p>
            <p>{t("recordTools.dedup.resolveBody")}</p>
          </li>
        </ul>
        <Link href="#learn-more" variant="text" className="text-primary">
          {t("settings.labels.learnMore")}
        </Link>
        <div className="mt-6 flex items-center justify-end gap-(--size-confirm-dialog-actions-gap)">
          <Button variant="secondary" size="record" onPress={onCancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button variant="primary" size="record" onPress={onProceed}>
            {t("recordTools.dedup.proceed")}
          </Button>
        </div>
      </div>
    </DedupModal>
  );
}

export interface DedupProgressDialogProps {
  onDismiss: () => void;
}

export function DedupProgressDialog({ onDismiss }: DedupProgressDialogProps) {
  const t = useUiTranslations();
  const titleId = useId();
  return (
    <DedupModal labelledBy={titleId} widthClassName="w-[38rem]">
      <div data-dedup-progress-dialog>
        <h2 id={titleId} className="sr-only">
          {t("recordTools.dedup.startedTitle")}
        </h2>
        <p className="mb-6 text-md text-confirm-dialog-body">
          {t("recordTools.dedup.startedBody")}
        </p>
        <div className="flex justify-center">
          <Button variant="secondary" size="record" onPress={onDismiss}>
            {t("recordTools.dedup.ok")}
          </Button>
        </div>
      </div>
    </DedupModal>
  );
}

export interface DedupConflictPopupProps {
  pluralLabel: string;
  summary: string;
  conflictMessage: string;
  onLater: () => void;
  onResolveNow: () => void;
}

export function DedupConflictPopup({
  pluralLabel,
  summary,
  conflictMessage,
  onLater,
  onResolveNow,
}: DedupConflictPopupProps) {
  const t = useUiTranslations();
  const titleId = useId();
  return (
    <DedupModal labelledBy={titleId} widthClassName="w-[32rem]" bodyClassName="p-0">
      <div data-dedup-conflict-popup>
        <div className="flex items-center justify-between bg-overlay px-6 py-3">
          <h2 id={titleId} className="text-md font-semibold text-surface">
            {t("recordTools.dedup.title", { plural: pluralLabel })}
          </h2>
          <Button
            variant="icon"
            size="compact"
            aria-label={t("recordTools.dedup.collapse")}
            className="text-surface"
            onPress={onLater}
          >
            <Icons.minus aria-hidden className="size-4" />
          </Button>
        </div>
        <div className="p-6">
          <p className="mb-1 text-md text-confirm-dialog-body">{summary}</p>
          <p className="mb-5 text-md text-confirm-dialog-body">{conflictMessage}</p>
          <div className="flex items-center justify-end gap-(--size-confirm-dialog-actions-gap)">
            <Link href="#do-it-later" variant="body" onPress={onLater}>
              {t("recordTools.dedup.later")}
            </Link>
            <Button variant="secondary" size="record" onPress={onResolveNow}>
              {t("recordTools.dedup.resolveNow")}
            </Button>
          </div>
        </div>
      </div>
    </DedupModal>
  );
}
