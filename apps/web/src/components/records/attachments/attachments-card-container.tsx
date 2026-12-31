"use client";

import type { ModuleApiName } from "@crm/core/records";
import { useState } from "react";
import { useReportRelatedCount } from "@/components/records/detail/related-counts";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { AttachDocumentDialog } from "./attach-document-dialog";
import { AttachLinkDialog } from "./attach-link-dialog";
import { AttachmentsCard, type AttachSource } from "./attachments-card";
import { CloudDrivesDialog } from "./cloud-drives-dialog";
import { useAttachments } from "./use-attachments";

export interface AttachmentsCardContainerProps {
  parentModule: ModuleApiName;
  parentId: string;
  targetId: string;
}

/** Data-connected Attachments card of a parent record's detail page. */
export function AttachmentsCardContainer({
  parentModule,
  parentId,
  targetId,
}: AttachmentsCardContainerProps) {
  const t = useUiTranslations();
  const attachments = useAttachments(parentModule, parentId);
  useReportRelatedCount(
    attachments.loading ? undefined : attachments.total,
    Boolean(attachments.error),
  );
  const [dialog, setDialog] = useState<"link" | "cloud" | "documents" | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function handleAttach(source: AttachSource) {
    if (source === "link") setDialog("link");
    if (source === "cloud") setDialog("cloud");
    if (source === "documents") setDialog("documents");
  }

  async function attachLink(url: string) {
    setSubmitting(true);
    setLinkError(null);
    try {
      await attachments.attachLink(url);
      setDialog(null);
    } catch {
      setLinkError(t("recordUi.attachments.attachLinkFailed"));
      toast({ variant: "danger", title: t("recordUi.attachments.attachLinkFailed") });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <AttachmentsCard
        targetId={targetId}
        rows={attachments.rows}
        total={attachments.total}
        loading={attachments.loading}
        error={attachments.error}
        uploading={attachments.uploading}
        hasMore={attachments.hasMore}
        loadingMore={attachments.loadingMore}
        onLoadMore={attachments.loadMore}
        onAttach={handleAttach}
        onFilesSelected={(files) => void attachments.upload(files)}
        onDownload={(row) => void attachments.download(row)}
        onDelete={attachments.remove}
      />
      <AttachLinkDialog
        open={dialog === "link"}
        onClose={() => {
          setDialog(null);
          setLinkError(null);
        }}
        onAttach={attachLink}
        submitting={submitting}
        error={linkError}
      />
      {dialog === "documents" ? (
        <AttachDocumentDialog
          onAttach={attachments.attachDocument}
          onClose={() => setDialog(null)}
        />
      ) : null}
      <CloudDrivesDialog open={dialog === "cloud"} onClose={() => setDialog(null)} />
    </>
  );
}
