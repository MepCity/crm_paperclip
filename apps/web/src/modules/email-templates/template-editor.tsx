"use client";

import { sanitizeEmailHtml } from "@crm/core/mail/email-html";
import { escapeHtml, mergeToken } from "@crm/core/mail/merge";
import { Code } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { TextField } from "@/components/ui/text-field";
import { toast } from "@/components/ui/toast";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { ErrorText } from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import { createEmailImages } from "@/modules/emails/email-images";
import {
  type ChosenImage,
  RichTextEditor,
  type RichTextEditorHandle,
} from "@/modules/emails/rich-text-editor";
import { htmlToPlainText } from "../../../../../packages/core/src/mail/html-text";
import { AttachmentsDialog } from "./attachments-dialog";
import { BlockEditor } from "./block-editor";
import type { AskField } from "./block-settings";
import { type Block, blocksHtml, isBlockLayout, readBlocks } from "./blocks";
import { FormatToolbar } from "./format-toolbar";
import { ImageDialog } from "./image-dialog";
import { MergeFieldPicker } from "./merge-field-picker";
import type { EmailTemplateContent, EmailTemplatesPort, MergeField, TemplateFile } from "./port";
import { losesSource } from "./source";
import { TemplatePreviewDialog } from "./template-preview";
import { UnsubscribeLinkButton } from "./unsubscribe-link-button";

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

/**
 * Writes one template: `template` is changed, without it a new one is made. A body with a block
 * layout opens as blocks, every other body as one text.
 */
export function TemplateEditor({
  titleId,
  port,
  module,
  template,
  folderId = null,
  layout = [],
  onSaved,
  onClose,
}: {
  titleId: string;
  port: EmailTemplatesPort;
  module: string;
  template?: EmailTemplateContent;
  /** Where a new template is put. */
  folderId?: string | null;
  /** The blocks a new template starts with; without any it is one text. */
  layout?: readonly Block[];
  onSaved: (template: EmailTemplateContent) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [name, setName] = useState(template?.name ?? "");
  const [subject, setSubject] = useState(template?.subject ?? "");
  const [body, setBody] = useState(
    template?.bodyHtml ?? (layout.length > 0 ? blocksHtml(layout) : ""),
  );
  const [blocks, setBlocks] = useState<readonly Block[] | null>(() =>
    layout.length > 0 ? layout : isBlockLayout(body) ? readBlocks(body) : null,
  );
  const [blocksChanged, setBlocksChanged] = useState(false);
  /** The HTML while it is written as code. */
  const [source, setSource] = useState<string | null>(null);
  const [files, setFiles] = useState<readonly TemplateFile[]>(template?.attachments ?? []);
  const [filesChanged, setFilesChanged] = useState(false);
  const [isInText, setIsInText] = useState(false);
  const [chosenImage, setChosenImage] = useState<ChosenImage | null>(null);
  const images = useMemo(() => createEmailImages((id) => port.readImage(id)), [port]);
  const [changed, setChanged] = useState(false);
  const [plain, setPlain] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [dialog, setDialog] = useState<
    "field" | "preview" | "leave" | "plain" | "image" | "attachments" | null
  >(null);
  const editor = useRef<RichTextEditorHandle>(null);
  const subjectInput = useRef<HTMLInputElement | null>(null);
  /** Where a merge field goes: the field last worked in, and whether `#` asked for it. */
  const target = useRef<{ in: "subject" | "body"; at: number; typed: boolean }>({
    in: blocks ? "subject" : "body",
    at: subject.length,
    typed: false,
  });
  /** A setting that asked for a merge field; it comes before `target`. */
  const setting = useRef<((token: string) => void) | null>(null);
  const askField: AskField = (insert) => {
    setting.current = insert;
    setDialog("field");
  };

  function changeBlocks(change: (blocks: readonly Block[]) => readonly Block[]) {
    // Several changes can come before the next render: an upload that ends while text is typed.
    setBlocks((current) => change(current ?? []));
    setBlocksChanged(true);
    setChanged(true);
  }
  /** What is on the screen now, also when it is still code. */
  const currentBody = () =>
    source !== null
      ? sanitizeEmailHtml(source)
      : blocks && blocksChanged
        ? blocksHtml(blocks)
        : body;

  /** Leaves the code: what is not allowed in a message is gone, and the writer is told. */
  function applySource() {
    if (source === null) return;
    const html = sanitizeEmailHtml(source);
    if (losesSource(source, html)) {
      toast({ variant: "info", title: t("modules.templates.sourceCleaned") });
    }
    setBody(html);
    setBlocks(isBlockLayout(html) ? readBlocks(html) : null);
    setBlocksChanged(false);
    setSource(null);
    editor.current = null;
    target.current = {
      in: isBlockLayout(html) ? "subject" : "body",
      at: subject.length,
      typed: false,
    };
  }
  function openSource() {
    setSource(currentBody());
    setIsInText(false);
  }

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
    if (setting.current) {
      setting.current(token);
      setting.current = null;
      setDialog(null);
      return;
    }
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
    editor.current?.replace(plainHtml(currentBody()));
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
    const bodyHtml = currentBody();
    if (source !== null && losesSource(source, bodyHtml)) {
      toast({ variant: "info", title: t("modules.templates.sourceCleaned") });
    }
    const input = {
      name: name.trim(),
      subject,
      bodyHtml,
      status,
      ...(filesChanged ? { attachmentIds: files.map(({ id }) => id) } : {}),
    };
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

  function typed(text: string) {
    if (text !== PICKER_KEY) return;
    target.current = { in: "body", at: 0, typed: true };
    setting.current = null;
    setDialog("field");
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
          <Button variant="rail" onPress={() => setDialog("attachments")}>
            {t("modules.observedFlows.attachments")}
            {files.length > 0 ? ` (${files.length})` : null}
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
      <div className={`relative mx-auto ${blocks ? "w-full max-w-7xl px-5" : "w-3/5"}`}>
        <FormatToolbar
          editor={editor}
          isDisabled={plain || source !== null || (blocks !== null && !isInText)}
          onImage={(image) => {
            setChosenImage(image);
            setDialog("image");
          }}
        >
          <Button
            variant="ghost"
            size="compact"
            aria-label={t("modules.observedFlows.source")}
            aria-pressed={source !== null}
            isDisabled={plain}
            onPress={source === null ? openSource : applySource}
          >
            <Code className="size-4" aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="compact"
            isDisabled={source !== null}
            onPress={() => {
              target.current = { ...target.current, typed: false };
              setting.current = null;
              setDialog("field");
            }}
          >
            {t("modules.templates.insertField")}
          </Button>
          <UnsubscribeLinkButton
            port={port}
            isDisabled={plain || source !== null || (blocks !== null && !isInText)}
            onInsert={(html) => editor.current?.insertHtml(html)}
          />
          {blocks ? null : (
            <div className="absolute left-full top-0 ml-4 flex items-center whitespace-nowrap">
              <Button
                variant="ghost"
                aria-pressed={plain}
                isDisabled={source !== null}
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
          )}
        </FormatToolbar>
        {source !== null ? (
          <textarea
            aria-label={t("modules.templates.sourceCode")}
            spellCheck={false}
            value={source}
            onChange={(event) => {
              setSource(event.target.value);
              setChanged(true);
            }}
            className="mt-4 min-h-[65vh] w-full border border-border bg-surface p-5 font-mono text-sm shadow-sm outline-none focus:ring-2 focus:ring-primary"
          />
        ) : blocks ? (
          <BlockEditor
            port={port}
            images={images}
            blocks={blocks}
            editor={editor}
            onAskField={askField}
            onTextFocus={(isText) => {
              setIsInText(isText);
              setting.current = null;
              target.current = isText
                ? { in: "body", at: 0, typed: false }
                : { in: "subject", at: subject.length, typed: false };
            }}
            onChange={changeBlocks}
            onTyped={typed}
          />
        ) : (
          <RichTextEditor
            ref={editor}
            label={t("modules.observedFlows.templateBody")}
            initial={body}
            images={images}
            onFocus={() => {
              target.current = { in: "body", at: 0, typed: false };
            }}
            onChange={(html) => {
              setBody(html);
              setChanged(true);
            }}
            onTyped={typed}
            className="mt-4 min-h-[65vh] border border-border bg-surface p-5 shadow-sm outline-none focus:ring-2 focus:ring-primary"
          />
        )}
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
      {dialog === "image" ? (
        <ImageDialog
          port={port}
          chosen={chosenImage}
          onInsert={({ imageId, alt, width }) => {
            editor.current?.insertHtml(
              `<img src="cid:${imageId}" alt="${escapeHtml(alt)}"${width ? ` width="${width}"` : ""}>`,
            );
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "attachments" ? (
        <AttachmentsDialog
          port={port}
          files={files}
          onChange={(change) => {
            setFiles(change);
            setFilesChanged(true);
            setChanged(true);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "preview" ? (
        <TemplatePreviewDialog
          port={port}
          images={images}
          module={module}
          subject={subject}
          bodyHtml={currentBody()}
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
