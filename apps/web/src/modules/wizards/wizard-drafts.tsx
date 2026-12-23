"use client";

import { formatDateTime } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import {
  moduleCreatePath,
  moduleListDefaultPath,
  moduleRecordEditPath,
  withSearchParams,
} from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import type { WizardDraftItem } from "@/server/wizards";
import { deleteDraft } from "./use-wizard-api";

/** The half-filled wizards of the person who looks, for one module. */
export function WizardDrafts({
  orgSlug,
  tab,
  module,
  drafts,
}: {
  orgSlug: string;
  tab: string;
  module: string;
  drafts: readonly WizardDraftItem[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [deleting, setDeleting] = useState<WizardDraftItem | null>(null);
  const [failed, setFailed] = useState(false);
  const nameOf = ({ name }: WizardDraftItem) => name || t("wizards.drafts.untitled");
  const href = ({ id, recordId }: WizardDraftItem) =>
    withSearchParams(
      recordId ? moduleRecordEditPath(orgSlug, tab, recordId) : moduleCreatePath(orgSlug, tab),
      new URLSearchParams({ draft: id }),
    );
  return (
    <section
      aria-labelledby="wizard-drafts-title"
      className="m-6 space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <Link href={moduleListDefaultPath(orgSlug, tab)}>{t("wizards.drafts.back")}</Link>
      <h1 id="wizard-drafts-title" className="font-semibold text-text text-xl">
        {t("wizards.drafts.title")}
      </h1>
      <p className="text-md text-text-muted">
        {t("wizards.drafts.intro", { module: display.getModulePlural(module) })}
      </p>
      {failed && <Alert variant="danger">{t("common.error")}</Alert>}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("wizards.drafts.draft")}</TableHead>
            <TableHead>{t("wizards.drafts.kind")}</TableHead>
            <TableHead>{t("wizards.drafts.wizard")}</TableHead>
            <TableHead>{t("wizards.drafts.screen")}</TableHead>
            <TableHead>{t("wizards.drafts.saved")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("wizards.drafts.delete")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={6} emptyMessage={t("records.utilities.noRecordsAvailable")}>
          {drafts.map((draft) => (
            <TableRow key={draft.id}>
              <TableCell>
                {draft.available ? (
                  <Link href={href(draft)}>{nameOf(draft)}</Link>
                ) : (
                  <>
                    {nameOf(draft)}
                    <span className="block text-text-muted">{t("wizards.drafts.unavailable")}</span>
                  </>
                )}
              </TableCell>
              <TableCell>
                {t(draft.recordId ? "wizards.drafts.edit" : "wizards.drafts.create")}
              </TableCell>
              <TableCell>{draft.wizardName}</TableCell>
              <TableCell>
                {draft.screenName ? display.getLayoutSectionLabel(module, draft.screenName) : "—"}
              </TableCell>
              <TableCell>{formatDateTime(draft.updatedAt, format)}</TableCell>
              <TableCell>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("wizards.drafts.deleteNamed", { name: nameOf(draft) })}
                  onPress={() => setDeleting(draft)}
                >
                  {t("wizards.drafts.delete")}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {deleting && (
        <ConfirmDialog
          tone="danger"
          isOpen
          title={t("wizards.drafts.deleteTitle")}
          message={t("wizards.drafts.deleteText", { name: nameOf(deleting) })}
          confirmLabel={t("wizards.drafts.delete")}
          cancelLabel={t("wizards.cancel")}
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          onConfirm={async () => {
            setFailed(false);
            await deleteDraft(orgSlug, deleting.id).catch(() => setFailed(true));
            router.refresh();
          }}
        />
      )}
    </section>
  );
}
