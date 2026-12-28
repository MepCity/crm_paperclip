"use client";

import { ConflictError } from "@crm/core/errors";
import { cleanTemplateHtml } from "@crm/core/inventory-templates/html";
import {
  DOCUMENT_SOURCE,
  FIXED_FIELDS,
  isDocumentModule,
  type LeafBlock,
  PRODUCT_COLUMNS,
  PRODUCT_SOURCE,
  type ProductColumn,
  type TemplateBlock,
  type TemplateDefinition,
  templateDefinitionSchema,
  VARIABLE_SOURCE,
} from "@crm/core/inventory-templates/model";
import { DATE_ONLY_SUFFIX, escapeHtml, mergeToken } from "@crm/core/mail/merge";
import {
  Code,
  Columns2,
  FileText,
  Image,
  ImagePlus,
  type LucideIcon,
  MapPin,
  Minus,
  MoveVertical,
  PenLine,
  Redo2,
  Rows3,
  SeparatorHorizontal,
  Sigma,
  Table,
  Tag,
  Type,
  Undo2,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TextField } from "@/components/ui/text-field";
import { toast } from "@/components/ui/toast";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { ErrorText } from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import { findBlock, updateBlock } from "@/modules/email-templates/block-list";
import { BlockStage } from "@/modules/email-templates/block-stage";
import { FormatToolbar } from "@/modules/email-templates/format-toolbar";
import { MergeFieldPicker } from "@/modules/email-templates/merge-field-picker";
import { losesSource } from "@/modules/email-templates/source";
import { RichTextEditor, type RichTextEditorHandle } from "@/modules/emails/rich-text-editor";
import { columnName, InventoryBlockSettings } from "./block-settings";
import { InventoryBlockView } from "./block-view";
import { fieldsFor, unknownFields, ZONES, type Zone } from "./fields";
import { useHistory } from "./history";
import { fixedLabel, OWNER_SOURCE } from "./labels";
import { type BlockType, newBlock } from "./new-block";
import { PageDialog } from "./page-dialog";
import type { InventoryTemplateContent, InventoryTemplatesPort, TemplateField } from "./port";
import { InventoryPreviewDialog } from "./preview-dialog";
import { blockStyle, sheetStyle } from "./print-sheet";
import { SourceField } from "./source-field";
import { useMarkedFields } from "./unknown-fields";

const NAME_REQUIRED: MessageKey = "modules.templates.nameRequired";

const PICKER_KEY = "#";
const PALETTE: readonly { type: BlockType; icon: LucideIcon }[] = [
  { type: "text", icon: Type },
  { type: "field", icon: Tag },
  { type: "products", icon: Rows3 },
  { type: "totals", icon: Sigma },
  { type: "address", icon: MapPin },
  { type: "image", icon: Image },
  { type: "logo", icon: ImagePlus },
  { type: "table", icon: Table },
  { type: "columns", icon: Columns2 },
  { type: "line", icon: Minus },
  { type: "spacer", icon: MoveVertical },
  { type: "signature", icon: PenLine },
  { type: "pageBreak", icon: SeparatorHorizontal },
];
/** Blocks of a quote, order or invoice; a letter has nothing to put into them. */
const DOCUMENT_ONLY: readonly BlockType[] = ["products", "totals", "address"];
/** Blocks that cannot repeat on every page. */
const PAGE_ONLY: readonly BlockType[] = ["products", "columns", "pageBreak"];

/** Writes one template: `template` is changed, without it a new one is made from `initial`. */
export function InventoryTemplateEditor({
  titleId,
  port,
  module,
  template,
  folderId = null,
  initial,
  onSaved,
  onClose,
}: {
  titleId: string;
  port: InventoryTemplatesPort;
  module: string;
  template?: InventoryTemplateContent;
  folderId?: string | null;
  initial: TemplateDefinition;
  onSaved: (template: InventoryTemplateContent) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [name, setName] = useState(template?.name ?? "");
  const history = useHistory<TemplateDefinition>(() => initial);
  const { value: definition, jumps } = history;
  const [zone, setZone] = useState<Zone>("body");
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [fields, setFields] = useState<readonly TemplateField[] | null>(null);
  const [hasLogo, setHasLogo] = useState(false);
  /** A new logo has the same address as the one before. */
  const [logoVersion, setLogoVersion] = useState(0);
  /** The HTML while it is written as code. */
  const [source, setSource] = useState<string | null>(null);
  const [isInText, setIsInText] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [dialog, setDialog] = useState<"field" | "preview" | "page" | "leave" | "unknown" | null>(
    null,
  );
  const root = useRef<HTMLDivElement>(null);
  const work = useRef<HTMLDivElement>(null);
  const editor = useRef<RichTextEditorHandle>(null);
  const code = useRef<HTMLTextAreaElement>(null);
  /** What a chosen field is for: a setting that asked, or the text last worked in. */
  const insert = useRef<((field: TemplateField) => void) | null>(null);
  const shownPort = useMemo(
    () => ({
      ...port,
      imageUrl: (id: string) =>
        id === "logo" ? `${port.imageUrl(id)}&v=${logoVersion}` : port.imageUrl(id),
    }),
    [port, logoVersion],
  );

  useEffect(() => {
    let live = true;
    port.listFields(module).then(
      (found) => {
        if (!live) return;
        setFields(found.fields);
        setHasLogo(found.hasLogo);
      },
      (failure) => live && setError(documentErrorKey(failure)),
    );
    return () => {
      live = false;
    };
  }, [port, module]);

  const isDocument = isDocumentModule(module);
  const baseLabel = (field: TemplateField) =>
    field.link
      ? field.link.module
        ? display.getFieldLabel(field.link.module, {
            apiName: field.name,
            label: field.label,
            ...(field.custom ? { custom: true } : {}),
          })
        : fixedLabel(t, OWNER_SOURCE, field.name)
      : field.module === PRODUCT_SOURCE &&
          isDocument &&
          (PRODUCT_COLUMNS as readonly string[]).includes(field.name)
        ? columnName(t, field.name as ProductColumn)
        : field.module === VARIABLE_SOURCE
          ? field.label
          : Object.hasOwn(FIXED_FIELDS, field.module)
            ? !isDocument && field.module === DOCUMENT_SOURCE && field.name === "Title"
              ? t("inventoryTemplates.fields.recordName")
              : fixedLabel(t, field.module, field.name)
            : display.getFieldLabel(module, {
                apiName: field.name,
                label: field.label,
                ...(field.custom ? { custom: true } : {}),
              });
  const labelOf = (field: TemplateField) =>
    field.name.endsWith(DATE_ONLY_SUFFIX)
      ? t("inventoryTemplates.fields.dateOnly", {
          label: baseLabel({ ...field, name: field.name.slice(0, -DATE_ONLY_SUFFIX.length) }),
        })
      : baseLabel(field);
  const sourceName = (id: string) => {
    const link = fields?.find((field) => field.link && field.module === id)?.link;
    if (link) return display.getFieldLabel(module, { apiName: link.field, label: link.label });
    return (id === PRODUCT_SOURCE && isDocument) || Object.hasOwn(FIXED_FIELDS, id)
      ? t(`inventoryTemplates.sources.${id}` as MessageKey)
      : display.getModulePlural(id);
  };
  const fieldName = (path: string) => {
    if (!fields) return "…";
    const known = fields?.find((field) => `${field.module}.${field.name}` === path);
    if (!known) return path;
    return known.link ? `${sourceName(known.module)}: ${labelOf(known)}` : labelOf(known);
  };
  /** What is written now, also while it is still code. */
  const written: TemplateDefinition =
    source !== null && definition.kind === "html"
      ? { ...definition, html: cleanTemplateHtml(source) }
      : definition;
  const unknown = fields ? unknownFields(written, fields, module) : [];
  const unknownPaths = [...new Set(unknown.map(({ path }) => path))];
  const marked = new Set(unknown.flatMap(({ blockId }) => blockId ?? []));
  useMarkedFields(() => work.current, unknownPaths);
  const pickerPort = useMemo(
    () => ({
      listMergeFields: async () =>
        fieldsFor(fields ?? (await port.listFields(module)).fields, definition.kind, zone, module),
    }),
    [port, module, fields, definition.kind, zone],
  );

  const changeBlocks = (
    change: (blocks: readonly TemplateBlock[]) => TemplateBlock[],
    what?: string,
  ) =>
    history.change(
      (current) =>
        current.kind === "design"
          ? ({ ...current, [zone]: change(current[zone]) } as TemplateDefinition)
          : current,
      what,
    );
  const changeText = (text: string) =>
    history.change(
      (current) =>
        current.kind === "html"
          ? { ...current, html: text }
          : current.kind === "text"
            ? { ...current, text }
            : current,
      "text",
    );
  const shownCode = source ?? (definition.kind === "text" ? definition.text : null);
  const changeCode = (text: string) => (source === null ? changeText(text) : setSource(text));

  function askField(use: (field: TemplateField) => void) {
    insert.current = use;
    setDialog("field");
  }
  /** Puts a field where the text was last worked in; `typed` is the key that asked for it. */
  function intoText(typed?: string) {
    const input = code.current;
    if (shownCode !== null && input) {
      const end = input.selectionStart;
      const start = typed ? end - typed.length : end;
      askField(({ module: from, name: field }) => {
        const token = mergeToken(from, field);
        changeCode(`${shownCode.slice(0, start)}${token}${shownCode.slice(end)}`);
        setTimeout(() => {
          input.focus();
          input.setSelectionRange(start + token.length, start + token.length);
        });
      });
    } else
      askField(({ module: from, name: field }) =>
        editor.current?.insertHtml(escapeHtml(mergeToken(from, field)), typed),
      );
  }
  const typed = (text: string) => {
    if (text === PICKER_KEY) intoText(PICKER_KEY);
  };

  function toggleSource() {
    if (definition.kind !== "html") return;
    if (source === null) {
      setSource(definition.html);
      return;
    }
    const html = cleanTemplateHtml(source);
    if (losesSource(source, html))
      toast({ variant: "info", title: t("inventoryTemplates.sourceCleaned") });
    if (html !== definition.html) changeText(html);
    setSource(null);
  }

  function chooseZone(next: Zone) {
    setZone(next);
    setChosenId(null);
    setIsInText(false);
    editor.current = null;
  }

  function travel(way: "undo" | "redo") {
    history[way]();
    // The text that had the caret is read again, so the keys go on working from the page.
    if (work.current?.contains(document.activeElement)) root.current?.focus();
    setIsInText(false);
    editor.current = null;
  }
  function onKeyDown(event: KeyboardEvent) {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || dialog) return;
    const key = event.key.toLowerCase();
    const way = key === "z" ? (event.shiftKey ? "redo" : "undo") : key === "y" ? "redo" : null;
    // A field of a form has steps of its own.
    if (!way || (event.target as Element).matches("input, textarea")) return;
    event.preventDefault();
    travel(way);
  }

  async function save(isSure = false) {
    if (saving) return;
    if (!name.trim()) {
      setError(NAME_REQUIRED);
      return;
    }
    const checked = templateDefinitionSchema.safeParse(written);
    if (!checked.success) {
      setError(
        checked.error.issues.some(({ path }) => path[0] === "products")
          ? "inventoryTemplates.productNameMissing"
          : "modules.documents.errors.invalid",
      );
      return;
    }
    if (unknown.length > 0 && !isSure) {
      setDialog("unknown");
      return;
    }
    setDialog(null);
    setSaving(true);
    setError(null);
    const input = { name: name.trim(), definition: written };
    try {
      const saved = template
        ? await port.update(template.id, { ...input, revision: template.revision })
        : await port.create({ ...input, module, folderId });
      toast({ variant: "success", title: t("modules.templates.saved") });
      onSaved(saved);
    } catch (failure) {
      setError(
        failure instanceof ConflictError
          ? "serverErrors.messages.templateChanged"
          : documentErrorKey(failure),
      );
      setSaving(false);
    }
  }

  const changed =
    history.changed || source !== null || name !== (template?.name ?? "") || !template;
  const leave = () => (changed ? setDialog("leave") : onClose());
  const nameOf = (type: BlockType) => t(`inventoryTemplates.blocks.${type}`);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hears the undo keys of everything inside.
    <div
      ref={root}
      tabIndex={-1}
      className="flex min-h-screen flex-col bg-bg outline-none"
      onKeyDown={onKeyDown}
    >
      <h2 id={titleId} className="sr-only">
        {t("inventoryTemplates.editor")}
      </h2>
      <header className="flex items-center gap-4 bg-rail-surface p-5 text-rail-item-active-text">
        <FileText className="size-8" aria-hidden />
        <div className="w-96 [&_input]:border-transparent [&_input]:bg-transparent [&_input]:text-rail-item-active-text">
          <TextField
            label={t("modules.observedFlows.templateName")}
            hideLabel
            placeholder={t("modules.observedFlows.enterATemplateName")}
            maxLength={200}
            value={name}
            onChange={(value) => {
              setName(value);
              setError(null);
            }}
          />
        </div>
        <span className="rounded bg-surface/20 px-2">{display.getModulePlural(module)}</span>
        <div className="ml-auto flex items-center gap-3">
          <Button variant="secondary" isDisabled={saving} onPress={leave}>
            {t("modules.observedFlows.cancel")}
          </Button>
          <Button variant="secondary" onPress={() => setDialog("preview")}>
            {t("modules.observedFlows.preview")}
          </Button>
          <Button isPending={saving} onPress={() => void save()}>
            {t("modules.observedFlows.save")}
          </Button>
        </div>
      </header>
      {error ? (
        <div className="bg-surface px-5 py-2">
          <ErrorText error={error} />
        </div>
      ) : null}
      {unknown.length > 0 ? (
        <section
          aria-label={t("inventoryTemplates.unknownFields", { count: unknownPaths.length })}
          className="border-b border-danger bg-surface px-5 py-2 text-sm text-danger"
        >
          <p className="font-semibold">
            {t("inventoryTemplates.unknownFields", { count: unknownPaths.length })}
          </p>
          <ul>
            {unknown.map(({ path, zone: at, blockId }) => (
              <li key={`${blockId}:${path}`} className="flex items-center gap-2">
                {t("inventoryTemplates.unknownField", { name: path })}
                {blockId ? (
                  <Button
                    variant="ghost"
                    size="compact"
                    onPress={() => {
                      if (at !== zone) chooseZone(at);
                      setChosenId(blockId);
                    }}
                  >
                    {t("inventoryTemplates.showProblem", { name: path })}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div
        className={`relative mx-auto w-full px-5 ${definition.kind === "design" ? "max-w-[1600px]" : "max-w-5xl"}`}
      >
        <FormatToolbar
          editor={editor}
          hasFonts={false}
          isDisabled={
            definition.kind === "text" ||
            source !== null ||
            (definition.kind === "design" && !isInText)
          }
        >
          {definition.kind === "html" ? (
            <Button
              variant="ghost"
              size="compact"
              aria-label={t("modules.observedFlows.source")}
              aria-pressed={source !== null}
              onPress={toggleSource}
            >
              <Code className="size-4" aria-hidden />
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="compact"
            isDisabled={definition.kind === "design" && !isInText}
            onPress={() => intoText()}
          >
            {t("modules.templates.insertField")}
          </Button>
          <Button variant="ghost" size="compact" onPress={() => setDialog("page")}>
            {t("inventoryTemplates.page.title")}
          </Button>
          {(
            [
              ["undo", Undo2, history.canUndo],
              ["redo", Redo2, history.canRedo],
            ] as const
          ).map(([way, Icon, can]) => (
            <Button
              key={way}
              variant="ghost"
              size="compact"
              aria-label={t(`inventoryTemplates.${way}`)}
              isDisabled={!can || source !== null}
              onPress={() => travel(way)}
            >
              <Icon className="size-4" aria-hidden />
            </Button>
          ))}
        </FormatToolbar>
        <div ref={work}>
          {definition.kind === "design" ? (
            <>
              <div
                role="tablist"
                aria-label={t("inventoryTemplates.zones.label")}
                className="mt-4 flex justify-center gap-6"
              >
                {ZONES.map((id) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={id === zone}
                    className={`pb-1 font-semibold ${id === zone ? "border-b-2 border-primary text-text" : "text-text-muted hover:text-text"}`}
                    onClick={() => chooseZone(id)}
                  >
                    {t(`inventoryTemplates.zones.${id}`)}
                    {id !== "body" && definition[id].length > 0
                      ? ` (${definition[id].length})`
                      : ""}
                  </button>
                ))}
              </div>
              {zone === "body" ? null : (
                <p className="mt-2 text-center text-sm text-text-muted">
                  {t(`inventoryTemplates.zoneHint.${zone}`)}
                </p>
              )}
              <BlockStage<TemplateBlock>
                key={zone}
                blocks={definition[zone]}
                palette={PALETTE.filter(
                  ({ type }) =>
                    (zone === "body" || !PAGE_ONLY.includes(type)) &&
                    (isDocument || !DOCUMENT_ONLY.includes(type)),
                )}
                nameOf={nameOf}
                create={(type) => newBlock(type, module, t, definition.page)}
                canPlace={(type, place) => !(type === "pageBreak" && place)}
                isMarked={({ id }) => marked.has(id)}
                chosenId={chosenId}
                onChange={changeBlocks}
                onChoose={(block) => {
                  // The same problem can be shown again later.
                  if (block?.id !== chosenId) setChosenId(null);
                  if (block?.type === "text" || block?.type === "table") return;
                  editor.current = null;
                  setIsInText(false);
                }}
                label={t("inventoryTemplates.layout")}
                className="print-sheet"
                style={{
                  ...sheetStyle(definition.page),
                  ...(zone === "body" ? {} : { minHeight: 0, paddingBlock: 40 }),
                }}
                columnsStyle={blockStyle}
                settings={(block, change) => (
                  <InventoryBlockSettings
                    key={block.id}
                    port={shownPort}
                    block={block}
                    hasLogo={hasLogo}
                    fieldName={fieldName}
                    onLogo={(has) => {
                      setHasLogo(has);
                      setLogoVersion((version) => version + 1);
                    }}
                    onAskField={askField}
                    onChange={change}
                  />
                )}
              >
                {(block, view) =>
                  block.type === "columns" ? null : (
                    <InventoryBlockView
                      block={block satisfies LeafBlock}
                      amountFormat={definition.page.amountFormat}
                      view={view}
                      jumps={jumps}
                      editor={editor}
                      port={shownPort}
                      hasLogo={hasLogo}
                      fieldName={fieldName}
                      onText={(change, what) =>
                        changeBlocks((current) => {
                          const found = findBlock(current, block.id)?.block;
                          return found ? updateBlock(current, change(found)) : [...current];
                        }, what)
                      }
                      onTextFocus={() => setIsInText(true)}
                      onTyped={typed}
                    />
                  )
                }
              </BlockStage>
            </>
          ) : shownCode !== null ? (
            <SourceField
              label={t(`inventoryTemplates.${definition.kind}Label`)}
              value={shownCode}
              unknown={unknownPaths}
              input={code}
              onChange={changeCode}
              onTyped={typed}
            />
          ) : definition.kind === "html" ? (
            <RichTextEditor
              key={jumps}
              ref={editor}
              label={t("inventoryTemplates.htmlLabel")}
              initial={definition.html}
              className="print-sheet print-text mt-4 min-h-[65vh] border border-border bg-white p-5 shadow-sm outline-none focus:ring-2 focus:ring-primary"
              onChange={changeText}
              onTyped={typed}
            />
          ) : null}
        </div>
      </div>
      <p className="mt-auto bg-accent-yellow/10 p-3 text-center text-text-muted">
        {t(
          definition.kind === "design" || !isDocument
            ? "inventoryTemplates.typeHint"
            : `inventoryTemplates.${definition.kind}Hint`,
        )}
      </p>
      {dialog === "field" ? (
        <MergeFieldPicker
          port={pickerPort}
          module={module}
          names={{ field: labelOf, source: sourceName }}
          onSelect={(field) => {
            insert.current?.(field);
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "page" ? (
        <PageDialog
          definition={definition}
          onChange={history.change}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "preview" ? (
        <InventoryPreviewDialog
          port={shownPort}
          module={module}
          definition={written}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "leave" || dialog === "unknown" ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setDialog(null)}
          title={t(
            dialog === "leave"
              ? "modules.templates.unsavedTitle"
              : "inventoryTemplates.unknownSave.title",
          )}
          message={t(
            dialog === "leave"
              ? "modules.templates.unsavedMessage"
              : "inventoryTemplates.unknownSave.message",
          )}
          confirmLabel={t(
            dialog === "leave"
              ? "modules.templates.leave"
              : "inventoryTemplates.unknownSave.confirm",
          )}
          cancelLabel={t("modules.emails.keepEditing")}
          onConfirm={dialog === "leave" ? onClose : () => void save(true)}
        />
      ) : null}
    </div>
  );
}
