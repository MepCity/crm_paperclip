"use client";

import { escapeHtml } from "@crm/core/mail/merge";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Highlighter,
  Image,
  Italic,
  Link,
  List,
  ListOrdered,
  type LucideIcon,
  Quote,
  Strikethrough,
  Table,
  Type,
  Underline,
} from "lucide-react";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { NoteColorPicker } from "@/components/records/notes/note-color-picker";
import { NoteLinkPopover } from "@/components/records/notes/note-link-popover";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Popover } from "@/components/ui/popover";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ChosenImage, RichTextEditorHandle } from "@/modules/emails/rich-text-editor";
import { type TableChange, tableHtml } from "../emails/email-editor-commands";
import { TableSizeForm } from "./table-size-form";

const FONTS = ["Arial", "Courier New", "Georgia", "Tahoma", "Times New Roman", "Verdana"];
/** The seven sizes browsers know for text, in pixels. */
const SIZES = [
  { id: "1", px: 10 },
  { id: "2", px: 13 },
  { id: "3", px: 16 },
  { id: "4", px: 18 },
  { id: "5", px: 24 },
  { id: "6", px: 32 },
  { id: "7", px: 48 },
];
const TABLE_CHANGES: readonly TableChange[] = [
  "rowBelow",
  "columnRight",
  "deleteRow",
  "deleteColumn",
  "deleteTable",
];

/** Formats the text that was last worked in; every button keeps the selection there. */
export function FormatToolbar({
  editor,
  isDisabled = false,
  isImageDisabled = isDisabled,
  hasFonts = true,
  onImage,
  children,
}: {
  editor: RefObject<RichTextEditorHandle | null>;
  isDisabled?: boolean;
  isImageDisabled?: boolean;
  /** Off where only one font can be used. */
  hasFonts?: boolean;
  /** Asks for an image: a new one, or changes to the one clicked in the text. */
  onImage?: (chosen: ChosenImage | null) => void;
  children?: ReactNode;
}) {
  const t = useUiTranslations();
  const tool = (label: string, Icon: LucideIcon, command: string) => (
    <Button
      variant="ghost"
      size="compact"
      aria-label={label}
      isDisabled={isDisabled}
      onPress={() => editor.current?.command(command)}
    >
      <Icon className="size-4" aria-hidden />
    </Button>
  );
  const color = (label: string, Icon: LucideIcon, command: string, allowNone = false) => (
    <PopoverTool label={label} icon={Icon} isDisabled={isDisabled}>
      {(close) => (
        <NoteColorPicker
          label={label}
          allowNone={allowNone}
          onPick={(value) => {
            editor.current?.command(command, value || "transparent");
            close();
          }}
          onClose={close}
        />
      )}
    </PopoverTool>
  );
  return (
    <div
      role="toolbar"
      aria-label={t("modules.observedFlows.templateFormatting")}
      className="sticky top-0 z-20 flex flex-wrap items-center gap-2 border border-border bg-bg p-2"
    >
      {hasFonts ? (
        <MenuTrigger>
          <Button variant="ghost" size="compact" isDisabled={isDisabled}>
            {t("modules.templates.tools.font")}
            <Icons.chevronDown className="ml-1 size-3" aria-hidden />
          </Button>
          <Menu
            aria-label={t("modules.templates.tools.font")}
            onAction={(key) => editor.current?.command("fontName", String(key))}
          >
            {FONTS.map((font) => (
              <MenuItem key={font} id={font}>
                {font}
              </MenuItem>
            ))}
          </Menu>
        </MenuTrigger>
      ) : null}
      <MenuTrigger>
        <Button variant="ghost" size="compact" isDisabled={isDisabled}>
          {t("modules.templates.tools.fontSize")}
          <Icons.chevronDown className="ml-1 size-3" aria-hidden />
        </Button>
        <Menu
          aria-label={t("modules.templates.tools.fontSize")}
          onAction={(key) => editor.current?.command("fontSize", String(key))}
        >
          {SIZES.map(({ id, px }) => (
            <MenuItem key={id} id={id}>
              {String(px)}
            </MenuItem>
          ))}
        </Menu>
      </MenuTrigger>
      {tool(t("modules.templates.tools.bold"), Bold, "bold")}
      {tool(t("modules.templates.tools.italic"), Italic, "italic")}
      {tool(t("modules.templates.tools.underline"), Underline, "underline")}
      {tool(t("recordUi.notes.strikethrough"), Strikethrough, "strikeThrough")}
      {color(t("recordUi.notes.fontColor"), Type, "foreColor")}
      {color(t("recordUi.notes.fontBackground"), Highlighter, "hiliteColor", true)}
      {tool(t("modules.templates.tools.alignLeft"), AlignLeft, "justifyLeft")}
      {tool(t("modules.templates.tools.alignCenter"), AlignCenter, "justifyCenter")}
      {tool(t("modules.templates.tools.alignRight"), AlignRight, "justifyRight")}
      {tool(t("recordUi.notes.numberedList"), ListOrdered, "insertOrderedList")}
      {tool(t("recordUi.notes.bulletedList"), List, "insertUnorderedList")}
      <PopoverTool label={t("modules.observedFlows.link")} icon={Link} isDisabled={isDisabled}>
        {(close) => (
          <NoteLinkPopover
            onClose={close}
            onInsert={(href, text) => {
              editor.current?.insertHtml(`<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`);
              close();
            }}
          />
        )}
      </PopoverTool>
      {onImage ? (
        <Button
          variant="ghost"
          size="compact"
          aria-label={t("modules.observedFlows.image")}
          isDisabled={isImageDisabled}
          onPress={() => onImage(editor.current?.chosenImage() ?? null)}
        >
          <Image className="size-4" aria-hidden />
        </Button>
      ) : null}
      <PopoverTool label={t("modules.observedFlows.table")} icon={Table} isDisabled={isDisabled}>
        {(close) =>
          editor.current?.isInTable() ? (
            <ul>
              {TABLE_CHANGES.map((change) => (
                <li key={change}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full justify-start"
                    onPress={() => {
                      editor.current?.changeTable(change);
                      close();
                    }}
                  >
                    {t(`modules.templates.tools.${change}`)}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <TableSizeForm
              onInsert={(rows, columns) => {
                editor.current?.insertHtml(tableHtml(rows, columns));
                close();
              }}
            />
          )
        }
      </PopoverTool>
      {tool(t("modules.observedFlows.quote"), Quote, "quote")}
      {children}
    </div>
  );
}

function PopoverTool({
  label,
  icon: Icon,
  isDisabled,
  children,
}: {
  label: string;
  icon: LucideIcon;
  isDisabled: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        ref={button}
        variant="ghost"
        size="compact"
        aria-label={label}
        isDisabled={isDisabled}
        onPress={() => setOpen(true)}
      >
        <Icon className="size-4" aria-hidden />
      </Button>
      <Popover
        title={label}
        hideTitle
        triggerRef={button}
        isOpen={open}
        onOpenChange={setOpen}
        placement="bottom start"
      >
        {children(() => setOpen(false))}
      </Popover>
    </>
  );
}
