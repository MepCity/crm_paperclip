"use client";

import { isAppError } from "@crm/core/errors";
import { formatDateTime, formatNumber } from "@crm/core/format";
import type { MassMailSkip } from "@crm/core/mass-mail/model";
import type { ModuleApiName } from "@crm/core/records";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/radio-group";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SelectItem } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { builtInViewLabel } from "@/i18n/record-labels";
import { useViews } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { DialogFrame } from "@/modules/documents/document-dialogs";
import { createHttpTemplatesPort } from "@/modules/email-templates/http-port";
import type {
  EmailTemplateContent,
  EmailTemplateItem,
  EmailTemplatesPort,
} from "@/modules/email-templates/port";
import { TemplatePreviewDialog } from "@/modules/email-templates/template-preview";
import { createEmailImages } from "@/modules/emails/email-images";
import { SendTimeFields, useSendTime } from "@/modules/emails/send-time";
import { type Audience, type AudiencePreview, createMassMailPort, type MassMailPort } from "./port";

/** Whom, what and when; tells before anything is sent how many get it and why others do not. */
export function CreateMassMailDialog({
  orgSlug,
  module,
  plural,
  ids,
  port: givenPort,
  templates: givenTemplates,
  onCreated,
  onClose,
}: {
  orgSlug: string;
  module: ModuleApiName;
  /** The built-in plural, which names the built-in views. */
  plural: string;
  /** The ticked records; without them a list view is chosen here. */
  ids?: readonly string[];
  port?: Pick<MassMailPort, "preview" | "create">;
  templates?: EmailTemplatesPort;
  /** Gets the sentence that says what happens now. */
  onCreated: (message: string) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const port = useMemo(
    () => givenPort ?? createMassMailPort(orgSlug, module),
    [givenPort, orgSlug, module],
  );
  const templatePort = useMemo(
    () => givenTemplates ?? createHttpTemplatesPort(orgSlug),
    [givenTemplates, orgSlug],
  );
  const images = useMemo(() => createEmailImages(templatePort.readImage), [templatePort]);
  const views = useViews(module, { enabled: !ids });
  // The ticks may change under the open window; it keeps what it was opened with.
  const [chosenIds] = useState(ids);
  const [viewId, setViewId] = useState<string | null>(null);
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [rows, setRows] = useState<readonly EmailTemplateItem[] | null>(null);
  const [rowsFailed, setRowsFailed] = useState(false);
  const [mailboxId, setMailboxId] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [shown, setShown] = useState<EmailTemplateContent | null>(null);
  const [mode, setMode] = useState("now");
  const when = useSendTime();
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [pending, setPending] = useState(false);

  const audience = useMemo<Audience | null>(
    () => (chosenIds ? { ids: chosenIds } : viewId ? { viewId } : null),
    [chosenIds, viewId],
  );
  const failed = t("massMail.create.failed");
  useEffect(() => {
    if (!audience) return;
    let live = true;
    setPreview(null);
    setPreviewError("");
    port.preview(audience).then(
      (result) => live && setPreview(result),
      (error) => live && setPreviewError(isAppError(error) ? error.message : failed),
    );
    return () => {
      live = false;
    };
  }, [port, audience, failed]);
  useEffect(() => {
    let live = true;
    templatePort.list().then(
      ({ templates }) =>
        live &&
        setRows(templates.filter((row) => row.status === "active" && row.module === module)),
      () => live && setRowsFailed(true),
    );
    return () => {
      live = false;
    };
  }, [templatePort, module]);

  const senders = preview?.senders ?? (preview?.sender ? [preview.sender] : []);
  const senderLabel = (sender: NonNullable<AudiencePreview["sender"]>) =>
    sender.name ? `${sender.name} <${sender.address}>` : sender.address;
  const selected =
    senders.find((sender) => preview?.canChoose !== false && sender.mailboxId === mailboxId) ??
    preview?.sender;

  async function create() {
    const scheduledAt = mode === "later" ? when.chosen() : null;
    const found: Record<string, string> = {};
    if (!audience) found.audience = t("massMail.create.chooseList");
    if (!templateId) found.template = t("massMail.create.chooseTemplate");
    if (mode === "later" && !scheduledAt) found.time = t("modules.emails.scheduleFuture");
    setErrors(found);
    if (!audience || !templateId || !selected || Object.keys(found).length || pending) return;
    setPending(true);
    try {
      await port.create({ audience, templateId, scheduledAt, mailboxId: selected.mailboxId });
      onCreated(
        scheduledAt
          ? t("massMail.create.scheduled", { time: formatDateTime(scheduledAt, format) })
          : t("massMail.create.started"),
      );
    } catch (error) {
      setErrors({ form: isAppError(error) ? error.message : failed });
      setPending(false);
    }
  }

  const number = (value: number) => formatNumber(value, format);
  const skipped = Object.entries(preview?.skipped ?? {}) as [MassMailSkip, number][];
  const alert = (text: string | undefined) =>
    text ? (
      <p role="alert" className="text-sm text-danger">
        {text}
      </p>
    ) : null;
  return (
    <>
      <DialogFrame title={t("massMail.create.title")} onClose={() => !pending && onClose()}>
        <div className="space-y-5 overflow-y-auto p-1">
          {chosenIds ? (
            <p>{t("massMail.create.toChosen", { count: chosenIds.length })}</p>
          ) : (
            <Choose
              label={t("massMail.create.to")}
              placeholder={t("massMail.create.chooseList")}
              options={(views.data ?? []).map((view) => ({
                value: view.id,
                label: builtInViewLabel(view, plural, display.getModulePlural(module, plural), t),
              }))}
              value={viewId}
              onChange={setViewId}
            />
          )}
          {alert(errors.audience)}
          {alert(previewError)}
          {preview?.sending === "closed" && alert(t("serverErrors.messages.mailSendingClosed"))}
          {audience && !preview && !previewError ? <Spinner /> : null}
          {preview ? (
            <div
              role="status"
              className="space-y-1 rounded-md border border-border bg-bg p-3 text-sm"
            >
              <p className="font-semibold">
                {t("massMail.create.ready", {
                  ready: number(preview.ready),
                  total: number(preview.total),
                })}
              </p>
              {skipped.length ? (
                <ul className="list-disc pl-5">
                  {skipped.map(([reason, count]) => (
                    <li key={reason}>
                      {t(`massMail.reasons.${reason}`)}: {number(count)}
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className="text-text-muted">
                {t("massMail.create.left", { count: number(preview.left) })}
              </p>
              {mode === "now" && preview.ready > preview.left ? (
                <p className="text-danger">{t("massMail.create.overLimit")}</p>
              ) : null}
            </div>
          ) : null}
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Choose
                label={t("massMail.create.template")}
                placeholder={t("massMail.create.chooseTemplate")}
                options={(rows ?? []).map((row) => ({ value: row.id, label: row.name }))}
                value={templateId}
                onChange={setTemplateId}
              />
            </div>
            <Button
              variant="secondary"
              isDisabled={!templateId}
              onPress={() =>
                templateId &&
                void templatePort
                  .get(templateId)
                  .then(setShown, () => setErrors({ template: failed }))
              }
            >
              {t("massMail.create.preview")}
            </Button>
          </div>
          {alert(errors.template ?? (rowsFailed ? t("modules.emails.templateFailed") : undefined))}
          {rows?.length === 0 ? (
            <p className="text-sm text-text-muted">{t("massMail.create.noTemplates")}</p>
          ) : null}
          <p className="text-sm text-text-muted">{t("massMail.create.wayOut")}</p>
          {preview?.defaultUnavailable && alert(t("modules.emails.defaultSenderUnavailable"))}
          {preview &&
            (preview.canChoose === false ? (
              selected && (
                <dl>
                  <dt>{t("modules.emails.fromField")}</dt>
                  <dd>{senderLabel(selected)}</dd>
                </dl>
              )
            ) : senders.length ? (
              <Choose
                label={t("modules.emails.fromField")}
                placeholder={t("modules.emails.chooseSender")}
                options={senders.map((sender) => ({
                  value: sender.mailboxId,
                  label: senderLabel(sender),
                }))}
                value={selected?.mailboxId ?? null}
                onChange={setMailboxId}
              />
            ) : (
              !preview.defaultUnavailable && alert(t("massMail.create.noAccount"))
            ))}
          <RadioGroup
            label={t("massMail.create.when")}
            value={mode}
            onChange={setMode}
            options={[
              { value: "now", label: t("massMail.create.now") },
              { value: "later", label: t("massMail.create.later") },
            ]}
          />
          {mode === "later" ? <SendTimeFields value={when} /> : null}
          {alert(errors.time)}
          {alert(errors.form)}
        </div>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" isDisabled={pending} onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button
            isPending={pending}
            isDisabled={preview !== null && (!selected || preview.ready === 0)}
            onPress={() => void create()}
          >
            {t(mode === "now" ? "massMail.create.send" : "modules.emails.scheduleConfirm")}
          </Button>
        </div>
      </DialogFrame>
      {shown ? (
        <TemplatePreviewDialog
          port={templatePort}
          images={images}
          module={module}
          subject={shown.subject}
          bodyHtml={shown.bodyHtml}
          onClose={() => setShown(null)}
        />
      ) : null}
    </>
  );
}

interface Option {
  value: string;
  label: string;
}
function Choose({
  label,
  placeholder,
  options,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  options: readonly Option[];
  value: string | null;
  onChange: (value: string) => void;
}) {
  const t = useUiTranslations();
  return (
    <SearchableSelect
      label={label}
      valueText={options.find((option) => option.value === value)?.label ?? placeholder}
      options={options}
      optionKey={(option) => option.value}
      optionText={(option) => option.label}
      selectedKey={value}
      onSelect={(option) => onChange(option.value)}
      searchLabel={t("common.actions.search")}
      panelTitle={label}
    >
      {(option) => (
        <SelectItem id={option.value} textValue={option.label}>
          {option.label}
        </SelectItem>
      )}
    </SearchableSelect>
  );
}
