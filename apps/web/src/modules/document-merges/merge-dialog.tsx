"use client";

import {
  type DocumentMerge,
  MERGE_HOURS,
  MERGE_INLINE_RECORDS,
  type MergeOutput,
} from "@crm/core/document-merges/model";
import { ConflictError, isAppError, NotFoundError } from "@crm/core/errors";
import type { PrintDocument } from "@crm/core/inventory-templates/print";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { attachmentsKey } from "@/components/records/attachments/use-attachments";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { RadioGroup } from "@/components/ui/radio-group";
import { Select, SelectItem } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access/permissions";
import { apiKeys } from "@/lib/api/client/query-keys";
import { printFile } from "@/lib/print-file";
import { DialogFrame, ErrorText } from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import { RecordCompose, type RecordRecipient } from "@/modules/emails/compose/record-compose";
import { PrintSheet } from "@/modules/inventory-templates/print-sheet";
import { createDocumentMergePort, type DocumentMergePort, saveFrom } from "./port";

const POLL_MS = 1_500;
const isUnderWay = (merge: DocumentMerge | null) =>
  merge?.status === "queued" || merge?.status === "running";

/** Fills a template of the module with one or several records and offers the file. */
export function MergeDialog({
  orgSlug,
  module,
  recordIds,
  recipient,
  port: givenPort,
  onClose,
}: {
  orgSlug: string;
  module: string;
  recordIds: readonly string[];
  /** Set on the page of one record: the document can go out as an attachment to this person. */
  recipient?: RecordRecipient;
  port?: DocumentMergePort;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const queryClient = useQueryClient();
  const permissions = usePermissions();
  const canAttach = permissions?.features.attachments?.create ?? true;
  const canMakeTemplates = permissions?.admin.manageTemplates ?? true;
  const canSend = recipient !== undefined && (permissions?.modules[module]?.sendEmail ?? true);
  const port = useMemo(() => givenPort ?? createDocumentMergePort(orgSlug), [givenPort, orgSlug]);
  const [templates, setTemplates] = useState<readonly { id: string; name: string }[] | null>(null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [preview, setPreview] = useState<PrintDocument | "left-out" | null>(null);
  const [output, setOutput] = useState<MergeOutput>("pdf");
  const [attach, setAttach] = useState(false);
  const [starting, setStarting] = useState(false);
  const [merge, setMerge] = useState<DocumentMerge | null>(null);
  const [reading, setReading] = useState<"print" | "email" | null>(null);
  const [attached, setAttached] = useState<File | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const total = recordIds.length;
  const recordId = recordIds[at] ?? "";

  useEffect(() => {
    let live = true;
    port.templates(module).then(
      (found) => {
        if (!live) return;
        setTemplates(found);
        setTemplateId(found[0]?.id ?? null);
      },
      (failure) => live && setError(documentErrorKey(failure)),
    );
    return () => {
      live = false;
    };
  }, [port, module]);

  useEffect(() => {
    if (!templateId) return;
    let live = true;
    setPreview(null);
    port.preview({ module, templateId, recordId }).then(
      (document) => {
        if (!live) return;
        setPreview(document);
        setError(null);
      },
      (failure) => {
        if (!live) return;
        if (failure instanceof NotFoundError) setPreview("left-out");
        else setError(documentErrorKey(failure));
      },
    );
    return () => {
      live = false;
    };
  }, [port, module, templateId, recordId]);

  // A long merge goes on without this window; as long as it is open, it shows how far it is.
  const waitingFor = isUnderWay(merge) ? merge?.id : undefined;
  useEffect(() => {
    if (!waitingFor) return;
    const timer = setInterval(() => {
      port.get(waitingFor).then(setMerge, (failure) => {
        // A lost connection is asked again; a merge that is gone does not come back.
        if (!(failure instanceof NotFoundError)) return;
        setMerge(null);
        setError(documentErrorKey(failure));
      });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [port, waitingFor]);

  // The card and the timeline of the page behind show the new file.
  const hasAttached = !isUnderWay(merge) && (merge?.attached ?? 0) > 0;
  useEffect(() => {
    if (!hasAttached) return;
    void queryClient.invalidateQueries({ queryKey: attachmentsKey(orgSlug, module, recordId) });
    void queryClient.invalidateQueries({ queryKey: apiKeys.timelines(orgSlug) });
  }, [queryClient, hasAttached, orgSlug, module, recordId]);

  async function start() {
    if (!templateId || starting) return;
    setStarting(true);
    setError(null);
    try {
      setMerge(await port.start({ module, templateId, recordIds: [...recordIds], output, attach }));
    } catch (failure) {
      setError(
        failure instanceof ConflictError
          ? "serverErrors.messages.mergesPending"
          : isAppError(failure) && failure.code === "permission_denied" && total > 1
            ? "serverErrors.messages.mergeNeedsExport"
            : documentErrorKey(failure),
      );
    } finally {
      setStarting(false);
    }
  }
  async function withFile(what: "print" | "email", use: (file: File) => void) {
    if (!merge || reading) return;
    setReading(what);
    setError(null);
    try {
      use(await port.file(merge.id));
    } catch (failure) {
      setError(documentErrorKey(failure));
    } finally {
      setReading(null);
    }
  }

  if (attached)
    return (
      <RecordCompose
        record={{ module, id: recordId }}
        recipient={recipient ?? null}
        initialFiles={[attached]}
        onClose={onClose}
        onSent={onClose}
      />
    );

  const footer = "flex shrink-0 flex-wrap items-center justify-end gap-3";
  return (
    <DialogFrame title={t("inventoryTemplates.merge.title")} wide={!merge} onClose={onClose}>
      <ErrorText error={error} />
      {merge ? (
        <>
          {isUnderWay(merge) ? (
            <div role="status" className="space-y-3">
              <p>
                {t("inventoryTemplates.merge.working", { done: merge.done, total: merge.total })}
              </p>
              <progress
                className="w-full"
                max={merge.total}
                value={merge.done}
                aria-label={t("inventoryTemplates.merge.title")}
              />
              {merge.total > MERGE_INLINE_RECORDS ? (
                <p className="text-sm text-text-muted">
                  {t("inventoryTemplates.merge.background")}
                </p>
              ) : null}
            </div>
          ) : merge.status === "ready" ? (
            <div role="status" className="space-y-2">
              <p className="font-semibold">{t("inventoryTemplates.merge.ready")}</p>
              <p className="break-words">{merge.fileName}</p>
              {merge.attached > 0 ? (
                <p>{t("inventoryTemplates.merge.attached", { count: merge.attached })}</p>
              ) : null}
              {merge.skipped > 0 ? (
                <p className="text-danger">
                  {t("inventoryTemplates.merge.skipped", { count: merge.skipped })}
                </p>
              ) : null}
              <p className="text-sm text-text-muted">
                {t("inventoryTemplates.merge.expires", { hours: MERGE_HOURS })}
              </p>
            </div>
          ) : (
            <p role="alert" className="text-danger">
              {t(`inventoryTemplates.merge.problems.${merge.problem ?? "failed"}`)}
            </p>
          )}
          <div className={footer}>
            <Button
              variant="secondary"
              onPress={onClose}
              className={isUnderWay(merge) ? "" : "mr-auto"}
            >
              {t("common.actions.close")}
            </Button>
            {isUnderWay(merge) ? null : (
              <Button variant="secondary" onPress={() => setMerge(null)}>
                {t("inventoryTemplates.merge.again")}
              </Button>
            )}
            {merge.status === "ready" ? (
              <>
                {canSend && merge.total === 1 && merge.output === "pdf" ? (
                  <Button
                    variant="secondary"
                    isPending={reading === "email"}
                    isDisabled={reading !== null}
                    onPress={() => void withFile("email", setAttached)}
                  >
                    {t("inventoryTemplates.merge.email")}
                  </Button>
                ) : null}
                {merge.output === "pdf" ? (
                  <Button
                    variant="secondary"
                    isPending={reading === "print"}
                    isDisabled={reading !== null}
                    onPress={() => void withFile("print", printFile)}
                  >
                    {t("inventoryTemplates.merge.print")}
                  </Button>
                ) : null}
                <Button onPress={() => saveFrom(port.fileUrl(merge.id))}>
                  {t("inventoryTemplates.merge.download")}
                </Button>
              </>
            ) : null}
          </div>
        </>
      ) : templates?.length === 0 ? (
        <>
          <p>{t("inventoryTemplates.merge.noTemplates")}</p>
          {canMakeTemplates ? (
            <a
              className="text-primary underline"
              href={`/crm/${orgSlug}/settings/templates?type=merge`}
            >
              {t("inventoryTemplates.merge.makeTemplate")}
            </a>
          ) : (
            <p className="text-text-muted">{t("inventoryTemplates.merge.noPermission")}</p>
          )}
          <div className={footer}>
            <Button variant="secondary" onPress={onClose}>
              {t("common.actions.close")}
            </Button>
          </div>
        </>
      ) : (
        <>
          {templates ? (
            <div className="flex shrink-0 flex-wrap items-end gap-4">
              <div className="w-72">
                <Select
                  label={t("inventoryTemplates.merge.template")}
                  items={templates}
                  value={templateId}
                  onChange={(key) => key !== null && setTemplateId(String(key))}
                >
                  {(item) => (
                    <SelectItem id={item.id} textValue={item.name}>
                      {item.name}
                    </SelectItem>
                  )}
                </Select>
              </div>
              {total > 1 ? (
                <div className="ml-auto flex items-center gap-2">
                  <Button
                    variant="icon"
                    aria-label={t("inventoryTemplates.merge.previous")}
                    isDisabled={at === 0}
                    onPress={() => setAt(at - 1)}
                  >
                    <Icons.chevronLeft className="size-5" />
                  </Button>
                  <span aria-live="polite">
                    {t("inventoryTemplates.merge.position", { at: at + 1, total })}
                  </span>
                  <Button
                    variant="icon"
                    aria-label={t("inventoryTemplates.merge.next")}
                    isDisabled={at === total - 1}
                    onPress={() => setAt(at + 1)}
                  >
                    <Icons.chevronRight className="size-5" />
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
          <div className="min-h-48 flex-1 overflow-auto bg-bg p-4">
            {preview === "left-out" ? (
              <p>{t("inventoryTemplates.merge.notThere")}</p>
            ) : preview ? (
              <PrintSheet
                document={preview}
                imageUrl={port.imageUrl}
                label={t("inventoryTemplates.preview.document")}
              />
            ) : error ? null : (
              <Spinner />
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-end gap-x-8 gap-y-3">
            {total > 1 ? (
              <RadioGroup
                name="merge-output"
                label={t("inventoryTemplates.merge.output")}
                orientation="horizontal"
                options={[
                  { value: "pdf", label: t("inventoryTemplates.merge.one") },
                  { value: "zip", label: t("inventoryTemplates.merge.each") },
                ]}
                value={output}
                onChange={(value) => setOutput(value as MergeOutput)}
              />
            ) : null}
            {canAttach ? (
              <Checkbox
                label={t("inventoryTemplates.merge.attach", { count: total })}
                isSelected={attach}
                onChange={setAttach}
              />
            ) : null}
          </div>
          <div className={footer}>
            <span className="mr-auto text-text-muted">
              {t("inventoryTemplates.merge.records", { count: total })}
            </span>
            <Button variant="secondary" onPress={onClose}>
              {t("common.actions.cancel")}
            </Button>
            <Button
              isPending={starting}
              isDisabled={!templateId || (total === 1 && preview === "left-out")}
              onPress={() => void start()}
            >
              {t("inventoryTemplates.merge.start")}
            </Button>
          </div>
        </>
      )}
    </DialogFrame>
  );
}
