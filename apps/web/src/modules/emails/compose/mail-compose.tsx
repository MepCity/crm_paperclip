"use client";

import { isAppError } from "@crm/core/errors";
import { formatDateTime } from "@crm/core/format";
import { hasEmailContent } from "@crm/core/mail/email-html";
import { inMailFont, type MailFont, mailFontStyle } from "@crm/core/mail/mail-font";
import { organizationAddressId } from "@crm/core/mail/sender-name";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { NoteColorPicker } from "@/components/records/notes/note-color-picker";
import { NoteFormatToolbar } from "@/components/records/notes/note-format-toolbar";
import { NoteLinkPopover } from "@/components/records/notes/note-link-popover";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Form } from "@/components/ui/form";
import { Select, SelectItem } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { saveBlob } from "@/lib/save-blob";
import { formatSize } from "@/modules/documents/file-types";
import { MailboxSettingsLink } from "@/modules/email-settings/mailbox-settings-link";
import { createFixtureTemplatesPort } from "@/modules/email-templates/fixture-port";
import { createHttpTemplatesPort } from "@/modules/email-templates/http-port";
import type { EmailTemplateItem, EmailTemplatesPort } from "@/modules/email-templates/port";
import { UnsubscribeLinkButton } from "@/modules/email-templates/unsubscribe-link-button";
import { resolveAllowedType } from "../../../../../../packages/core/src/attachments/file-policy";
import { htmlToPlainText } from "../../../../../../packages/core/src/mail/html-text";
import {
  hasUnsubscribeLink,
  severalRecipients,
  withoutUnsubscribe,
} from "../../../../../../packages/core/src/mail/merge";
import {
  formatRecipientList,
  parseRecipientList,
} from "../../../../../../packages/core/src/mail/recipient-list";
import { createEmailImages } from "../email-images";
import type { MessageDraftSeed } from "../message-compose";
import { RichTextEditor, type RichTextEditorHandle } from "../rich-text-editor";
import { ScheduleDialog } from "../schedule-dialog";
import {
  createHttpDraftsPort,
  createMemoryDraftsPort,
  type DraftAttachment,
  type DraftContent,
  type MailDraft,
  type MailDraftsPort,
  type RecordRef,
} from "./drafts-port";
import {
  browserComposeOrg,
  createHttpComposePort,
  fetchMailFont,
  fetchSignatures,
} from "./http-port";
import {
  type ComposeMailbox,
  type ComposeMailInput,
  type ComposeSenderSelection,
  type ComposeSignature,
  composeAttachmentByteLimit,
  fixtureComposePort,
  type MailComposePort,
} from "./port";
import { TemplatePicker } from "./template-picker";
import { useDraft } from "./use-draft";

const recipientFields = ["To", "Cc", "Bcc"] as const;

export interface MailComposeProps {
  /** Null while they are being read. */
  mailboxes: readonly ComposeMailbox[] | null;
  senderSelection?: ComposeSenderSelection;
  port?: MailComposePort;
  drafts?: MailDraftsPort;
  templates?: EmailTemplatesPort;
  /** Reads the writer's signatures; organization routes use the HTTP default. */
  signatures?: () => Promise<readonly ComposeSignature[]>;
  /** Reads the font new messages are written in; organization routes use the HTTP default. */
  font?: () => Promise<MailFont>;
  initialTo?: string;
  initialMessage?: MessageDraftSeed["initialMessage"];
  /** Attached as soon as the window opens; the message then is a draft. */
  initialFiles?: readonly File[];
  /** The record the message is about: its values fill templates and its card lists the draft. */
  record?: RecordRef;
  /** Reopens a stored draft instead of starting a new message. */
  draftId?: string;
  onClose: () => void;
  onSent: (result: { id: string; scheduledAt?: string | null }) => void;
}

export function MailCompose(props: MailComposeProps) {
  const t = useUiTranslations();
  const { port, drafts, templates, signatures, font, draftId, onClose } = props;
  const orgSlug = browserComposeOrg();
  const ports = useMemo(
    () => ({
      // Existing app mounts pass the fixture; organization routes use the HTTP default.
      port:
        (!port || port === fixtureComposePort) && orgSlug
          ? createHttpComposePort(orgSlug)
          : (port ?? fixtureComposePort),
      drafts: drafts ?? (orgSlug ? createHttpDraftsPort(orgSlug) : createMemoryDraftsPort()),
      templates:
        templates ?? (orgSlug ? createHttpTemplatesPort(orgSlug) : createFixtureTemplatesPort()),
      signatures: signatures ?? (orgSlug ? () => fetchSignatures() : async () => []),
      font: font ?? (orgSlug ? () => fetchMailFont() : undefined),
    }),
    [port, drafts, templates, signatures, font, orgSlug],
  );
  const [draft, setDraft] = useState<MailDraft | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!draftId) return;
    let live = true;
    ports.drafts.get(draftId).then(
      (found) => live && setDraft(found),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [ports, draftId]);

  if (draftId && !draft) {
    return (
      <TopAlignedModal isOpen onOpenChange={(open) => !open && onClose()}>
        <div className="space-y-4 p-6">
          {failed ? <p role="alert">{t("modules.emails.draftGone")}</p> : <Spinner />}
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.close")}
          </Button>
        </div>
      </TopAlignedModal>
    );
  }
  return <ComposeWindow {...props} {...ports} draft={draft} />;
}

function ComposeWindow({
  mailboxes,
  senderSelection,
  port,
  drafts,
  templates,
  signatures: readSignatures,
  font: readFont,
  initialTo = "",
  initialMessage,
  initialFiles,
  record,
  draft,
  onClose,
  onSent,
}: Omit<MailComposeProps, "port" | "drafts" | "templates" | "signatures" | "font" | "draftId"> & {
  port: MailComposePort;
  drafts: MailDraftsPort;
  templates: EmailTemplatesPort;
  signatures: NonNullable<MailComposeProps["signatures"]>;
  font: MailComposeProps["font"];
  draft: MailDraft | null;
}) {
  const t = useUiTranslations();
  const orgFormat = useFormat();
  const orgSlug = browserComposeOrg();
  const titleId = useId();
  const [id] = useState(() => draft?.id ?? crypto.randomUUID());
  const about = draft ? draft.record : (record ?? null);
  const { status, change, flush, store, discard } = useDraft(drafts, id, draft?.updatedAt);

  const canChoose = senderSelection?.canChoose !== false;
  const [mailboxId, setMailboxId] = useState<string | null>(null);
  const replyToMessageId = draft?.replyToMessageId ?? initialMessage?.replyToMessageId;
  const replySenderId = draft?.replySenderId ?? initialMessage?.replySenderId;
  const chosenId = canChoose ? (mailboxId ?? replySenderId) : undefined;
  const defaultId = senderSelection?.defaultId;
  const unavailable = senderSelection?.defaultUnavailable === true;
  const mailbox =
    mailboxes?.find((item) => item.id === chosenId) ??
    mailboxes?.find((item) => item.id === defaultId) ??
    (!senderSelection && canChoose
      ? mailboxes?.find((item) => !replyToMessageId || organizationAddressId(item.id) === null)
      : undefined);
  const needsSenderChoice = Boolean(!mailbox && (unavailable || mailboxes?.length));
  const senderLabel = (item: ComposeMailbox) =>
    item.name ? `${item.name} <${item.address}>` : item.address;
  const [content, setContent] = useState<DraftContent>(() => ({
    to: draft?.to ?? initialTo,
    cc: draft?.cc ?? "",
    bcc: draft?.bcc ?? "",
    subject: draft?.subject ?? initialMessage?.subject ?? "",
    bodyHtml: draft?.bodyHtml ?? initialMessage?.bodyHtml ?? "",
    ...(replyToMessageId ? { replyToMessageId } : {}),
    record: about,
  }));
  const latest = useRef(content);
  const [visible, setVisible] = useState({
    Cc: Boolean(draft?.cc),
    Bcc: Boolean(draft?.bcc),
  });
  const [files, setFiles] = useState<readonly DraftAttachment[]>(draft?.attachments ?? []);
  const [uploading, setUploading] = useState<{ name: string; share: number } | null>(null);
  const [connectionNeeded, setConnectionNeeded] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [dialog, setDialog] = useState<
    | "template"
    | "schedule"
    | "discard"
    | "unsaved"
    | "noSubject"
    | "noBody"
    | "empty"
    | "unsubscribe"
    | null
  >(null);
  const busy = useRef(false);
  /** When the message is to leave; null sends it now. */
  const plan = useRef<string | null>(null);
  /** The user chose one message to each recipient, so that each can carry their own link. */
  const separately = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const editor = useRef<RichTextEditorHandle>(null);
  const images = useMemo(
    () => createEmailImages((image) => templates.readImage(image)),
    [templates],
  );
  const [signatures, setSignatures] = useState<readonly ComposeSignature[]>([]);
  const [signatureId, setSignatureId] = useState("");
  const [font, setFont] = useState<MailFont | null>(null);
  const signed = useRef<string | null>(null);
  const signing = useRef(false);
  const locked = pending || uploading !== null;

  function update(part: Partial<DraftContent>) {
    setError("");
    latest.current = { ...latest.current, ...part };
    setContent(latest.current);
    if (!signing.current) change(latest.current);
  }

  /** Puts the text above a signature; the ending alone is not a message worth a draft. */
  function sign(signature: ComposeSignature | undefined, text = "") {
    const ending = signature ? `<div><br></div><div>${signature.bodyHtml}</div>` : "";
    signing.current = !text;
    editor.current?.replace(`${text}${ending}`);
    signing.current = false;
    signed.current = text ? null : latest.current.bodyHtml;
    setSignatureId(signature?.id ?? "");
  }

  /** Nothing was written yet: the body is empty or still the signature that was put there. */
  const unwritten = () =>
    !hasEmailContent(latest.current.bodyHtml) || latest.current.bodyHtml === signed.current;

  function chooseSignature(id: string) {
    const signature = signatures.find((item) => item.id === id);
    if (unwritten()) return sign(signature);
    // Words are never replaced: another signature goes to the caret.
    if (signature) editor.current?.insertHtml(`<div>${signature.bodyHtml}</div>`);
    setSignatureId(id);
  }

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    readFont?.().then(setFont, () => {});
    readSignatures().then(
      (list) => {
        setSignatures(list);
        const own = list.find((item) => item.isDefault);
        if (!draft && own && !hasEmailContent(latest.current.bodyHtml)) sign(own);
      },
      // Without its signatures the window still writes and sends.
      () => {},
    );
  });

  /** The draft stays; only a text that could not be stored asks before it is lost. */
  async function close() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    const safe = await flush();
    busy.current = false;
    setPending(false);
    if (safe) onClose();
    else setDialog("unsaved");
  }

  /** To, Cc and Bcc; null after saying what is wrong with them. */
  function recipients() {
    const { to, cc, bcc } = latest.current;
    const parsed = [to, cc, bcc].map(parseRecipientList);
    const count = parsed.reduce((total, field) => total + field.recipients.length, 0);
    const wrong = parsed.some((field) => field.invalid.length)
      ? t("modules.emails.invalidRecipients")
      : !count
        ? t("modules.emails.requireRecipient")
        : count > 100
          ? t("modules.emails.recipientLimit")
          : "";
    if (wrong) setError(wrong);
    return wrong ? null : parsed;
  }

  /** `confirmed`: the user already agreed to send without a subject or text (A5-12). */
  async function send(confirmed = false) {
    if (busy.current || !mailboxes || needsSenderChoice) return;
    const { subject, bodyHtml } = latest.current;
    const parsed = recipients();
    if (!parsed) return;
    const people = parsed.flatMap((field) => field.recipients);
    if (!separately.current && hasUnsubscribeLink(bodyHtml) && severalRecipients(people)) {
      setDialog("unsubscribe");
      return;
    }
    const noSubject = !subject.trim();
    const noBody = !hasEmailContent(bodyHtml) && files.length === 0;
    if (!confirmed && (noSubject || noBody)) {
      setDialog(noSubject && noBody ? "empty" : noSubject ? "noSubject" : "noBody");
      return;
    }
    busy.current = true;
    setPending(true);
    setError("");
    const body = htmlToPlainText(bodyHtml);
    const input = {
      idempotencyKey: id,
      to: parsed[0]?.recipients ?? [],
      cc: parsed[1]?.recipients ?? [],
      bcc: parsed[2]?.recipients ?? [],
      subject,
      body,
      bodyHtml: font ? inMailFont(bodyHtml, font) : bodyHtml,
      summary: body.slice(0, 2000),
      attachments: files.map((file) => ({
        id: file.id,
        name: file.name,
        size: file.size,
        contentType: resolveAllowedType({ fileName: file.name }).mediaType,
        blobRef: `draft:${id}:${file.id}`,
      })),
      ...(about ? { record: about } : {}),
      ...(latest.current.replyToMessageId
        ? { replyToMessageId: latest.current.replyToMessageId }
        : {}),
      ...(plan.current ? { scheduledAt: plan.current } : {}),
      ...(separately.current ? { separately: true } : {}),
    };
    // Whatever the answer is, the message is in Drafts first.
    const kept = await store(latest.current);
    try {
      const from = mailbox && {
        mailboxId: mailbox.id,
        from: { address: mailbox.address, ...(mailbox.name ? { name: mailbox.name } : {}) },
      };
      const result = await port.send(from ? ({ ...input, ...from } as ComposeMailInput) : input);
      await discard().catch(() => {});
      onSent(result);
      onClose();
    } catch (failure) {
      const needsConnection = isAppError(failure) && failure.code === "mail_not_connected";
      setConnectionNeeded(needsConnection);
      const reason = needsConnection
        ? t("modules.emails.notConnectedError")
        : isAppError(failure) && failure.code === "record_locked"
          ? failure.message
          : t("modules.emails.sendError");
      setError(`${reason} ${t(kept ? "modules.emails.keptInDrafts" : "modules.emails.notKept")}`);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function attach(picked: readonly File[]) {
    if (picked.length === 0) return;
    setError("");
    const total = [...files, ...picked].reduce((sum, file) => sum + file.size, 0);
    if (files.length + picked.length > 50 || total > composeAttachmentByteLimit) {
      setError(t("modules.emails.attachmentLimitError"));
      return;
    }
    try {
      for (const file of picked) {
        if (!file.name || file.name.length > 255) throw new Error("name");
        resolveAllowedType({ fileName: file.name, mediaType: file.type });
      }
    } catch {
      setError(t("modules.emails.attachmentTypeError"));
      return;
    }
    try {
      for (const [index, file] of picked.entries()) {
        setUploading({ name: file.name, share: 0 });
        // The files belong to the stored draft, so it has to exist first.
        if (index === 0 && !(await store(latest.current))) throw new Error("draft");
        const stored = await drafts.attach(id, file, (share) =>
          setUploading({ name: file.name, share }),
        );
        setFiles((current) => [...current, stored]);
      }
    } catch (failure) {
      setError(
        t(
          isAppError(failure) && failure.code === "validation"
            ? "modules.emails.attachmentRefused"
            : "modules.emails.attachmentFailed",
        ),
      );
    } finally {
      setUploading(null);
    }
  }

  const attached = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the files a window starts with, once.
  useEffect(() => {
    if (attached.current || !initialFiles?.length) return;
    attached.current = true;
    void attach(initialFiles);
  }, []);

  async function detach(file: DraftAttachment) {
    setError("");
    try {
      await drafts.detach(id, file.id);
      setFiles((current) => current.filter((entry) => entry.id !== file.id));
    } catch {
      setError(t("modules.emails.attachmentFailed"));
    }
  }

  async function insertTemplate(template: EmailTemplateItem) {
    const filled = await templates.render(template.id, about);
    if (filled.hasFiles) {
      // The message keeps its own copy: the template may change or go before it is sent.
      if (!(await store(latest.current))) throw new Error("draft");
      setFiles(await drafts.addTemplateFiles(id, template.id));
    }
    if (unwritten())
      sign(
        signatures.find((item) => item.id === signatureId),
        filled.bodyHtml,
      );
    else editor.current?.insertHtml(filled.bodyHtml);
    if (!latest.current.subject.trim()) update({ subject: filled.subject.slice(0, 998) });
  }

  const fieldLabel = (field: "To" | "Cc" | "Bcc") =>
    field === "To"
      ? t("modules.emails.toField")
      : field === "Cc"
        ? t("modules.emails.ccField")
        : t("modules.emails.bccField");
  const partOf = { To: "to", Cc: "cc", Bcc: "bcc" } as const;

  return (
    <>
      <TopAlignedModal
        isOpen
        onOpenChange={(open) => {
          if (!open) void close();
        }}
        aria-labelledby={titleId}
        panelClassName="max-w-full"
      >
        <div className="max-h-screen overflow-y-auto p-6 text-text">
          <h2 id={titleId} className="mb-4 text-xl font-semibold">
            {t("modules.emails.composeTitle")}
          </h2>
          <Form
            validationBehavior="aria"
            onKeyDown={(event) => {
              // Enter in To, Cc, Bcc or Subject must not send: only the Send button does.
              if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
                event.preventDefault();
              }
            }}
            onSubmit={(event) => {
              event.preventDefault();
              plan.current = null;
              separately.current = false;
              void send();
            }}
          >
            {unavailable && (
              <p role="alert" className="rounded-md bg-accent-yellow/10 p-3 text-sm">
                {t("modules.emails.defaultSenderUnavailable")}
              </p>
            )}
            {!canChoose && mailbox ? (
              <dl>
                <dt>{t("modules.emails.fromField")}</dt>
                <dd>{senderLabel(mailbox)}</dd>
              </dl>
            ) : canChoose && mailboxes?.length ? (
              <Select
                label={t("modules.emails.fromField")}
                items={mailboxes}
                value={mailbox?.id ?? null}
                placeholder={t("modules.emails.chooseSender")}
                onChange={(key) => setMailboxId(String(key))}
                isDisabled={locked}
              >
                {(item) => {
                  const label = senderLabel(item);
                  return (
                    <SelectItem id={item.id} textValue={label}>
                      {label}
                    </SelectItem>
                  );
                }}
              </Select>
            ) : mailboxes && !unavailable ? (
              <p data-no-mailbox className="rounded-md bg-accent-yellow/10 p-3 text-sm">
                {t("modules.emails.notConnectedNotice")} <MailboxSettingsLink orgSlug={orgSlug} />
              </p>
            ) : null}
            {recipientFields.map((field) => {
              if (field !== "To" && !visible[field]) return null;
              const part = partOf[field];
              const parsed = parseRecipientList(content[part]);
              return (
                <div key={field}>
                  <TextField
                    label={fieldLabel(field)}
                    value={content[part]}
                    isDisabled={pending}
                    onChange={(value) => update({ [part]: value })}
                    isInvalid={parsed.invalid.length > 0}
                    errorMessage={t("modules.emails.enterValidEmail")}
                  />
                  <ul
                    aria-label={t("modules.emails.recipientsOf", { field: fieldLabel(field) })}
                    className="mt-1 flex flex-wrap gap-1"
                  >
                    {parsed.recipients.map((recipient) => (
                      <li
                        key={recipient.address}
                        className="rounded-md bg-primary-subtle px-2 py-1 text-sm"
                      >
                        {recipient.name
                          ? `${recipient.name} <${recipient.address}>`
                          : recipient.address}
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t("modules.emails.removeRecipient", {
                            field: fieldLabel(field),
                            address: recipient.address,
                          })}
                          isDisabled={pending}
                          onPress={() =>
                            update({
                              [part]: [
                                formatRecipientList(
                                  parsed.recipients.filter(
                                    (item) => item.address !== recipient.address,
                                  ),
                                ),
                                ...parsed.invalid,
                              ]
                                .filter(Boolean)
                                .join("; "),
                            })
                          }
                        >
                          ×
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            <div className="flex gap-2">
              {(["Cc", "Bcc"] as const)
                .filter((field) => !visible[field])
                .map((field) => (
                  <Button
                    key={field}
                    variant="ghost"
                    size="sm"
                    isDisabled={pending}
                    onPress={() => setVisible((previous) => ({ ...previous, [field]: true }))}
                  >
                    {fieldLabel(field)}
                  </Button>
                ))}
            </div>
            <TextField
              label={t("modules.emails.subject")}
              value={content.subject}
              maxLength={998}
              onChange={(subject) => update({ subject })}
              isDisabled={pending}
            />
            <div className="rounded-md border border-border">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-1">
                <NoteFormatToolbar
                  colorPicker={NoteColorPicker}
                  linkPopover={NoteLinkPopover}
                  onCommand={(command, value, text) =>
                    editor.current?.command(command, value, text)
                  }
                />
                {signatures.length ? (
                  <select
                    aria-label={t("modules.emails.signature")}
                    className="ml-auto rounded-md border border-border bg-surface px-2 py-1 text-sm"
                    value={signatureId}
                    disabled={locked}
                    onChange={(event) => chooseSignature(event.target.value)}
                  >
                    <option value="">{t("modules.emails.noSignature")}</option>
                    {signatures.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                ) : null}
                <UnsubscribeLinkButton
                  port={templates}
                  isDisabled={locked}
                  onInsert={(html) => editor.current?.insertHtml(html)}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  isDisabled={locked}
                  onPress={() => setDialog("template")}
                >
                  {t("modules.emails.insertTemplate")}
                </Button>
              </div>
              <RichTextEditor
                ref={editor}
                label={t("modules.emails.message")}
                initial={content.bodyHtml}
                images={images}
                isDisabled={pending}
                onChange={(bodyHtml) => update({ bodyHtml })}
                {...(font ? { style: mailFontStyle(font) } : {})}
                className="min-h-48 overflow-auto p-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div>
              <Button
                variant="secondary"
                isDisabled={locked}
                onPress={() => fileInput.current?.click()}
              >
                {t("modules.emails.attachFiles")}
              </Button>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                aria-label={t("modules.emails.attachFiles")}
                disabled={locked}
                onChange={(event) => {
                  const picked = Array.from(event.target.files ?? []);
                  event.target.value = "";
                  void attach(picked);
                }}
              />
              <p className="text-sm text-text-muted">{t("modules.emails.attachmentsLimit")}</p>
              <ul aria-label={t("modules.emails.attachments")}>
                {files.map((file, index) => (
                  <li key={file.id} className="flex items-center justify-between gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onPress={() =>
                        drafts.readAttachment(id, file.id).then(
                          (blob) => saveBlob(blob, file.name),
                          () => setError(t("modules.emails.attachmentFailed")),
                        )
                      }
                    >
                      {file.name}
                    </Button>
                    <span className="ml-auto text-sm text-text-muted">
                      {formatSize(file.size, orgFormat.language ?? orgFormat.locale)}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("modules.emails.removeAttachment", { index: index + 1 })}
                      isDisabled={locked}
                      onPress={() => void detach(file)}
                    >
                      {t("modules.emails.remove")}
                    </Button>
                  </li>
                ))}
                {uploading ? (
                  <li className="text-sm text-text-muted">
                    {uploading.name}{" "}
                    <progress max={1} value={uploading.share} aria-label={uploading.name} />
                  </li>
                ) : null}
              </ul>
            </div>
            {error && (
              <p role="alert" className="text-danger">
                {error}
                {connectionNeeded && mailbox && orgSlug && (
                  <>
                    {" "}
                    <MailboxSettingsLink orgSlug={orgSlug} />
                  </>
                )}
              </p>
            )}
            <div className="flex items-center justify-end gap-2">
              <p role="status" className="mr-auto text-sm text-text-muted">
                {status.state === "saving"
                  ? t("modules.emails.draftSaving")
                  : status.state === "saved"
                    ? t("modules.emails.draftSaved", { time: formatDateTime(status.at, orgFormat) })
                    : status.state === "failed"
                      ? t("modules.emails.draftFailed")
                      : ""}
              </p>
              <Button variant="ghost" isDisabled={locked} onPress={() => setDialog("discard")}>
                {t("modules.emails.discardConfirm")}
              </Button>
              <Button variant="secondary" isDisabled={locked} onPress={() => void close()}>
                {t("common.actions.close")}
              </Button>
              <Button
                variant="secondary"
                isDisabled={locked || !mailboxes || needsSenderChoice}
                onPress={() => {
                  if (recipients()) setDialog("schedule");
                }}
              >
                {t("modules.emails.schedule")}
              </Button>
              <Button
                variant="primary"
                type="submit"
                isPending={pending}
                isDisabled={locked || !mailboxes || needsSenderChoice}
              >
                {t("modules.emails.send")}
              </Button>
            </div>
          </Form>
        </div>
      </TopAlignedModal>
      {dialog === "template" ? (
        <TemplatePicker
          port={templates}
          module={about?.module}
          onSelect={insertTemplate}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "schedule" ? (
        <ScheduleDialog
          title={t("modules.emails.scheduleTitle")}
          confirmLabel={t("modules.emails.scheduleConfirm")}
          onClose={() => setDialog(null)}
          onSchedule={(at) => {
            plan.current = at;
            separately.current = false;
            setDialog(null);
            void send();
          }}
        />
      ) : null}
      {dialog === "noSubject" || dialog === "noBody" || dialog === "empty" ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setDialog(null)}
          title={t(
            dialog === "empty"
              ? "modules.emails.emptyTitle"
              : dialog === "noSubject"
                ? "modules.emails.noSubjectTitle"
                : "modules.emails.noBodyTitle",
          )}
          message={t("modules.emails.emptyMessage")}
          confirmLabel={t("modules.emails.sendAnyway")}
          cancelLabel={t("modules.emails.keepEditing")}
          onConfirm={() => {
            setDialog(null);
            void send(true);
          }}
        />
      ) : null}
      {dialog === "unsubscribe" ? (
        <ConfirmDialog
          isOpen
          // Sending may have opened the next question already.
          onOpenChange={(open) => !open && setDialog((now) => (now === "unsubscribe" ? null : now))}
          title={t("modules.emails.unsubscribeTitle")}
          message={t("modules.emails.unsubscribeMessage")}
          details={
            <div className="mb-4">
              <Button
                variant="secondary"
                size="record"
                onPress={() => {
                  setDialog(null);
                  editor.current?.replace(withoutUnsubscribe(latest.current.bodyHtml));
                  void send();
                }}
              >
                {t("modules.emails.unsubscribeRemove")}
              </Button>
            </div>
          }
          confirmLabel={t("modules.emails.sendSeparately")}
          cancelLabel={t("modules.emails.keepEditing")}
          onConfirm={() => {
            setDialog(null);
            separately.current = true;
            void send();
          }}
        />
      ) : null}
      {dialog === "discard" || dialog === "unsaved" ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setDialog(null)}
          title={t(
            dialog === "discard" ? "modules.emails.discardTitle" : "modules.emails.unsavedTitle",
          )}
          message={t(
            dialog === "discard"
              ? "modules.emails.discardMessage"
              : "modules.emails.unsavedMessage",
          )}
          confirmLabel={t(
            dialog === "discard"
              ? "modules.emails.discardConfirm"
              : "modules.emails.closeWithoutSaving",
          )}
          cancelLabel={t("modules.emails.keepEditing")}
          onConfirm={async () => {
            if (dialog === "unsaved") return onClose();
            try {
              await discard();
              onClose();
            } catch {
              setDialog(null);
              setError(t("modules.emails.discardFailed"));
            }
          }}
        />
      ) : null}
    </>
  );
}
