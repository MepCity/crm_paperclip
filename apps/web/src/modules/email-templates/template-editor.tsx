"use client";

import { sanitizeNoteHtml } from "@crm/core/records/note-html";
import { Code, Image, Link, Quote, Table } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NoteLinkPopover } from "@/components/records/notes/note-link-popover";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Popover } from "@/components/ui/popover";
import { Select, SelectItem } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { toast } from "@/components/ui/toast";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { DialogFrame, ErrorText } from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import {
  EMAIL_BODY_CLASS,
  RichTextEditor,
  type RichTextEditorHandle,
} from "@/modules/emails/rich-text-editor";
import { htmlToPlainText } from "../../../../../packages/core/src/mail/html-text";
import { escapeHtml, mergeToken } from "../../../../../packages/core/src/mail/merge";
import { MergeFieldPicker } from "./merge-field-picker";
import type { EmailTemplateContent, EmailTemplatesPort, MergeField, TemplatePreview } from "./port";

const PICKER_KEY = "#";
const NAME_REQUIRED: MessageKey = "modules.templates.nameRequired";

/** One line per block, without any formatting. */
function plainHtml(html: string): string {
  const text = htmlToPlainText(html);
  if (!text) return "";
  return text
    .split("\n")
    .map((line) => `<div>${line ? escapeHtml(line) : "<br>"}</div>`)
    .join("");
}

/** Writes one template: `template` is changed, without it a new one is made. */
export function TemplateEditor({
  titleId,
  port,
  module,
  template,
  folderId = null,
  onSaved,
  onClose,
}: {
  titleId: string;
  port: EmailTemplatesPort;
  module: string;
  template?: EmailTemplateContent;
  /** Where a new template is put. */
  folderId?: string | null;
  onSaved: (template: EmailTemplateContent) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [name, setName] = useState(template?.name ?? "");
  const [subject, setSubject] = useState(template?.subject ?? "");
  const [body, setBody] = useState(template?.bodyHtml ?? "");
  const [changed, setChanged] = useState(false);
  const [plain, setPlain] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [dialog, setDialog] = useState<"field" | "preview" | "leave" | "plain" | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const linkButton = useRef<HTMLButtonElement>(null);
  const editor = useRef<RichTextEditorHandle>(null);
  const subjectInput = useRef<HTMLInputElement | null>(null);
  /** Where a merge field goes: the field last worked in, and whether `#` asked for it. */
  const target = useRef<{ in: "subject" | "body"; at: number; typed: boolean }>({
    in: "body",
    at: 0,
    typed: false,
  });

  function changeSubject(value: string) {
    const caret = subjectInput.current?.selectionStart ?? value.length;
    const typed = value.length === subject.length + 1 && value[caret - 1] === PICKER_KEY;
    target.current = { in: "subject", at: caret, typed };
    setSubject(value);
    setChanged(true);
    if (typed) setDialog("field");
  }

  function insertField(field: MergeField) {
    const token = mergeToken(field.module, field.name);
    const place = target.current;
    if (place.in === "subject") {
      const start = place.typed ? place.at - 1 : place.at;
      setSubject(`${subject.slice(0, start)}${token}${subject.slice(place.at)}`);
      setChanged(true);
    } else {
      editor.current?.insertHtml(escapeHtml(token), place.typed ? PICKER_KEY : undefined);
    }
    target.current = { ...place, at: place.at + token.length, typed: false };
    setDialog(null);
  }

  function makePlain() {
    editor.current?.replace(plainHtml(body));
    setPlain(true);
    setDialog(null);
  }

  async function save(status: "active" | "draft") {
    if (saving) return;
    if (!name.trim()) {
      setError(NAME_REQUIRED);
      return;
    }
    setSaving(true);
    setError(null);
    const input = { name: name.trim(), subject, bodyHtml: body, status };
    try {
      const saved = template
        ? await port.update(template.id, input)
        : await port.create({ ...input, module, folderId });
      toast({ variant: "success", title: t("modules.templates.saved") });
      onSaved(saved);
    } catch (failure) {
      setError(documentErrorKey(failure));
      setSaving(false);
    }
  }

  const leave = () => (changed ? setDialog("leave") : onClose());

  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <h2 id={titleId} className="sr-only">
        {t("modules.observedFlows.emailTemplateEditor")}
      </h2>
      <header className="flex items-center gap-4 bg-rail-surface text-rail-item-active-text p-5">
        <Icons.file className="size-8" aria-hidden />
        <div className="w-96 space-y-1 [&_input]:border-transparent [&_input]:bg-transparent [&_input]:text-rail-item-active-text">
          <TextField
            label={t("modules.observedFlows.templateName")}
            hideLabel
            placeholder={t("modules.observedFlows.enterATemplateName")}
            maxLength={200}
            value={name}
            onChange={(value) => {
              setName(value);
              setChanged(true);
              setError(null);
            }}
          />
          <TextField
            label={t("modules.observedFlows.templateSubject")}
            hideLabel
            placeholder={t("modules.observedFlows.enterTemplateSubject")}
            maxLength={998}
            value={subject}
            onChange={changeSubject}
            onFocus={(event) => {
              subjectInput.current = event.target as HTMLInputElement;
              target.current = { in: "subject", at: subject.length, typed: false };
            }}
            onBlur={(event) => {
              const at = (event.target as HTMLInputElement).selectionStart ?? subject.length;
              if (!target.current.typed) target.current = { in: "subject", at, typed: false };
            }}
          />
        </div>
        <span className="rounded bg-surface/20 px-2">{display.getModulePlural(module)}</span>
        <div className="ml-auto flex items-center gap-3">
          <Button variant="ghost" isDisabled>
            {t("modules.observedFlows.attachments")}
          </Button>
          <Button variant="secondary" isDisabled={saving} onPress={leave}>
            {t("modules.observedFlows.cancel")}
          </Button>
          <Button variant="secondary" onPress={() => setDialog("preview")}>
            {t("modules.observedFlows.preview")}
          </Button>
          <MenuTrigger>
            <Button isDisabled={saving}>
              {t("modules.observedFlows.save")}
              <Icons.chevronDown className="ml-2 size-3" />
            </Button>
            <Menu
              aria-label={t("modules.observedFlows.saveTemplate")}
              onAction={(key) => void save(key === "draft" ? "draft" : "active")}
            >
              <MenuItem id="active">{t("modules.observedFlows.saveNow")}</MenuItem>
              {/* A draft is its creator's alone, so nobody else can turn the template into one. */}
              <MenuItem id="draft" isDisabled={template ? !template.isMine : false}>
                {t("modules.observedFlows.saveAsDraft")}
              </MenuItem>
            </Menu>
          </MenuTrigger>
        </div>
      </header>
      {error ? (
        <div className="bg-surface px-5 py-2">
          <ErrorText error={error} />
        </div>
      ) : null}
      <div className="relative mx-auto w-3/5">
        <div
          role="toolbar"
          aria-label={t("modules.observedFlows.templateFormatting")}
          className="flex flex-wrap items-center gap-2 border border-border bg-surface-muted p-2"
        >
          <span className="px-3">{t("modules.observedFlows.verdana")}</span>
          <span className="px-2">10⌄</span>
          {(
            [
              ["Bold", "B", "bold"],
              ["Italic", "I", "italic"],
              ["Underline", "U", "underline"],
              ["Strikethrough", "S", "strikeThrough"],
              ["Align left", "≡", "justifyLeft"],
              ["Center", "≡", "justifyCenter"],
              ["Numbered list", "1.", "insertOrderedList"],
              ["Bulleted list", "•", "insertUnorderedList"],
            ] as const
          ).map(([label, text, command]) => (
            <Button
              key={label}
              variant="ghost"
              size="compact"
              aria-label={label}
              isDisabled={plain || command.startsWith("justify")}
              onPress={() => editor.current?.command(command)}
            >
              {text}
            </Button>
          ))}
          <Button
            ref={linkButton}
            aria-label={t("modules.observedFlows.link")}
            variant="ghost"
            size="compact"
            isDisabled={plain}
            onPress={() => setLinkOpen(true)}
          >
            <Link className="size-4" aria-hidden />
          </Button>
          <Popover
            title={t("modules.observedFlows.link")}
            hideTitle
            triggerRef={linkButton}
            isOpen={linkOpen}
            onOpenChange={setLinkOpen}
            placement="bottom start"
          >
            <NoteLinkPopover
              onClose={() => setLinkOpen(false)}
              onInsert={(href, text) => {
                editor.current?.insertHtml(`<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`);
                setLinkOpen(false);
              }}
            />
          </Popover>
          {[
            { label: t("modules.observedFlows.image"), icon: Image },
            { label: t("modules.observedFlows.table"), icon: Table },
            { label: t("modules.observedFlows.source"), icon: Code },
            { label: t("modules.observedFlows.quote"), icon: Quote },
          ].map(({ label, icon: Icon }) => (
            <Button key={label} aria-label={label} variant="ghost" size="compact" isDisabled>
              <Icon className="size-4" aria-hidden />
            </Button>
          ))}
          <Button
            variant="ghost"
            size="compact"
            onPress={() => {
              target.current = { ...target.current, typed: false };
              setDialog("field");
            }}
          >
            {t("modules.templates.insertField")}
          </Button>
          <div className="absolute left-full top-0 ml-4 flex items-center whitespace-nowrap">
            <Button
              variant="ghost"
              aria-pressed={plain}
              onPress={() => {
                if (plain) setPlain(false);
                else if (/<(?!\/?(?:div|p|br)\b)[a-z]/i.test(body)) setDialog("plain");
                else setPlain(true);
              }}
            >
              {t(plain ? "modules.observedFlows.html" : "modules.observedFlows.plainText")}
            </Button>
            <span aria-hidden>|</span>
            <Button variant="ghost" isDisabled className="data-disabled:opacity-100!">
              {t("modules.observedFlows.showTips")}
            </Button>
          </div>
        </div>
        <RichTextEditor
          ref={editor}
          label={t("modules.observedFlows.templateBody")}
          initial={body}
          onFocus={() => {
            target.current = { in: "body", at: 0, typed: false };
          }}
          onChange={(html) => {
            setBody(html);
            setChanged(true);
          }}
          onTyped={(text) => {
            if (text !== PICKER_KEY) return;
            target.current = { in: "body", at: 0, typed: true };
            setDialog("field");
          }}
          className="mt-4 min-h-[65vh] border border-border bg-surface p-5 shadow-sm outline-none focus:ring-2 focus:ring-primary"
        />
      </div>
      <p className="mt-auto bg-accent-yellow/10 p-3 text-center text-text-muted">
        {t("modules.observedFlows.typeToInsertAMergeField")}
      </p>
      {dialog === "field" ? (
        <MergeFieldPicker
          port={port}
          module={module}
          onSelect={insertField}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "preview" ? (
        <TemplatePreviewDialog
          port={port}
          module={module}
          subject={subject}
          bodyHtml={body}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "leave" || dialog === "plain" ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setDialog(null)}
          title={t(
            dialog === "leave" ? "modules.templates.unsavedTitle" : "modules.templates.plainTitle",
          )}
          message={t(
            dialog === "leave"
              ? "modules.templates.unsavedMessage"
              : "modules.templates.plainMessage",
          )}
          confirmLabel={t(
            dialog === "leave" ? "modules.templates.leave" : "modules.templates.removeFormatting",
          )}
          cancelLabel={t("modules.emails.keepEditing")}
          onConfirm={dialog === "leave" ? onClose : makePlain}
        />
      ) : null}
    </div>
  );
}

function TemplatePreviewDialog({
  port,
  module,
  subject,
  bodyHtml,
  onClose,
}: {
  port: EmailTemplatesPort;
  module: string;
  subject: string;
  bodyHtml: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [recordId, setRecordId] = useState<string | null>(null);
  const [shown, setShown] = useState<TemplatePreview | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  useEffect(() => {
    let live = true;
    port.preview({ module, subject, bodyHtml, recordId }).then(
      (result) => live && setShown(result),
      (failure) => live && setError(documentErrorKey(failure)),
    );
    return () => {
      live = false;
    };
  }, [port, module, subject, bodyHtml, recordId]);
  return (
    <DialogFrame title={t("modules.observedFlows.preview")} wide onClose={onClose}>
      {!shown && !error ? <Spinner /> : null}
      <ErrorText error={error} />
      {shown ? (
        <>
          {shown.records.length > 0 ? (
            <Select
              label={t("modules.templates.previewWith")}
              items={shown.records}
              value={shown.recordId}
              onChange={(key) => setRecordId(String(key))}
            >
              {(item) => (
                <SelectItem id={item.id} textValue={item.name}>
                  {item.name}
                </SelectItem>
              )}
            </Select>
          ) : (
            <p className="text-sm text-text-muted">{t("modules.templates.noPreviewRecord")}</p>
          )}
          <p className="font-semibold">{shown.subject}</p>
          <div
            className={`${EMAIL_BODY_CLASS} min-h-48 overflow-auto border border-border p-4`}
            // biome-ignore lint/security/noDangerouslySetInnerHtml: rebuilt from the allowlist.
            dangerouslySetInnerHTML={{ __html: sanitizeNoteHtml(shown.bodyHtml) }}
          />
        </>
      ) : null}
      <div className="flex justify-end">
        <Button size="record" onPress={onClose}>
          {t("common.actions.close")}
        </Button>
      </div>
    </DialogFrame>
  );
}
