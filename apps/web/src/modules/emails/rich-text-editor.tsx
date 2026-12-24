"use client";

import { sanitizeEmailHtml } from "@crm/core/mail/email-html";
import { type CSSProperties, type ReactNode, type Ref, useImperativeHandle, useRef } from "react";
import {
  applyNoteEditorCommand,
  saveSelection,
} from "@/components/records/notes/note-editor-commands";
import {
  applyEmailEditorCommand,
  changeTable,
  enclosing,
  type TableChange,
} from "./email-editor-commands";
import { type EmailImages, screenHtml } from "./email-images";

/** Shows links and lists as such; the app's base styles remove both. */
export const EMAIL_BODY_CLASS =
  "[&_a]:text-primary [&_a]:underline [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_img]:inline-block [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:text-xl [&_h2]:font-bold [&_h3]:text-lg [&_h3]:font-bold";

/** An image in the text that was clicked. */
export interface ChosenImage {
  alt: string;
  width: number | null;
  change: (values: { alt: string; width: number | null }) => void;
}

export interface RichTextEditorHandle {
  command: (command: string, value?: string, text?: string) => void;
  /**
   * Puts cleaned markup at the caret, or at the end when the editor never had one. `typed` is
   * replaced when it stands right before the caret: the character that opened a picker.
   */
  insertHtml: (html: string, typed?: string) => void;
  replace: (html: string) => void;
  /** Changes the table around the caret; false when the caret is not in one. */
  changeTable: (change: TableChange) => boolean;
  isInTable: () => boolean;
  chosenImage: () => ChosenImage | null;
}

/** These cannot stand inside a paragraph; the browser would split it when it reads them again. */
const BLOCK_HTML = /<(?:table|div|hr|blockquote|h[1-6]|ul|ol)\b/i;

const FOCUS_RETRY_MS = 20;
const FOCUS_RETRIES = 50;

/** The editable body of an email. It keeps its own markup; `initial` only fills it once. */
export function RichTextEditor({
  ref,
  label,
  initial,
  images,
  isDisabled = false,
  className,
  style,
  onChange,
  onTyped,
  onFocus,
}: {
  ref?: Ref<RichTextEditorHandle>;
  label: string;
  initial: string;
  /** Loads the uploaded images of the text; without it only their alternative text shows. */
  images?: EmailImages;
  isDisabled?: boolean;
  className?: string;
  style?: CSSProperties;
  onChange: (html: string) => void;
  onTyped?: (text: string) => void;
  onFocus?: () => void;
}): ReactNode {
  const editor = useRef<HTMLDivElement | null>(null);
  const range = useRef<Range | null>(null);
  const image = useRef<HTMLImageElement | null>(null);

  const fill = (root: HTMLElement, html: string) => {
    root.innerHTML = screenHtml(html);
    images?.show(root);
  };
  const changed = () => {
    if (!editor.current) return;
    onChange(sanitizeEmailHtml(editor.current.innerHTML));
    range.current = saveSelection(editor.current) ?? range.current;
  };

  useImperativeHandle(ref, () => ({
    command(command, value, text) {
      const run = (tries: number) => {
        const root = editor.current;
        if (!root) return;
        const at = range.current;
        root.focus();
        // These commands act on the focused field only, and a menu or colour picker keeps the
        // focus until it has closed.
        if (document.activeElement !== root && tries > 0) {
          setTimeout(run, FOCUS_RETRY_MS, tries - 1);
          return;
        }
        applyEmailEditorCommand(root, command, value, text, at);
        changed();
      };
      run(FOCUS_RETRIES);
    },
    insertHtml(html, typed) {
      const root = editor.current;
      if (!root) return;
      let at = range.current;
      if (!at || !root.contains(at.commonAncestorContainer)) {
        at = document.createRange();
        at.selectNodeContents(root);
        at.collapse(false);
      }
      const { startContainer: node, startOffset: offset } = at;
      if (typed && at.collapsed && node.textContent?.slice(0, offset).endsWith(typed)) {
        if (node.nodeType === Node.TEXT_NODE) at.setStart(node, offset - typed.length);
      }
      // Not `execCommand`: it acts on the focused field, and a picker still holds the focus here.
      const fragment = at.createContextualFragment(screenHtml(html));
      at.deleteContents();
      const paragraph = BLOCK_HTML.test(html) && enclosing(root, at, "p, h1, h2, h3, h4, h5, h6");
      if (paragraph) at.setStartAfter(paragraph);
      at.insertNode(fragment);
      at.collapse(false);
      images?.show(root);
      onChange(sanitizeEmailHtml(root.innerHTML));
      range.current = at;
    },
    replace(html) {
      if (!editor.current) return;
      fill(editor.current, html);
      range.current = null;
      changed();
    },
    changeTable(change) {
      if (!editor.current || !changeTable(editor.current, range.current, change)) return false;
      changed();
      return true;
    },
    isInTable: () =>
      editor.current !== null && enclosing(editor.current, range.current, "td, th") !== null,
    chosenImage() {
      const chosen = image.current;
      if (!chosen || !editor.current?.contains(chosen)) return null;
      return {
        alt: chosen.alt,
        width: Number(chosen.getAttribute("width")) || null,
        change({ alt, width }) {
          chosen.alt = alt;
          if (width) chosen.setAttribute("width", String(width));
          else chosen.removeAttribute("width");
          changed();
        },
      };
    },
  }));

  return (
    // biome-ignore lint/a11y/useSemanticElements: rich text needs contentEditable.
    <div
      ref={(node) => {
        if (node && editor.current === null) fill(node, initial);
        editor.current = node ?? editor.current;
      }}
      role="textbox"
      aria-label={label}
      aria-multiline="true"
      aria-disabled={isDisabled || undefined}
      contentEditable={!isDisabled}
      suppressContentEditableWarning
      tabIndex={0}
      data-paper
      style={style}
      className={`${EMAIL_BODY_CLASS} ${className ?? ""}`}
      onInput={(event) => {
        changed();
        const { data } = event.nativeEvent as InputEvent;
        if (data) onTyped?.(data);
      }}
      onKeyUp={changedSelection}
      onMouseUp={changedSelection}
      onClick={(event) => {
        image.current = event.target instanceof HTMLImageElement ? event.target : null;
        // A link in the text is edited, not followed.
        if (event.target instanceof Element && event.target.closest("a")) event.preventDefault();
      }}
      onFocus={() => {
        // A closing dialog gives the focus back without the caret, which would then be at the start.
        const at = range.current;
        if (at && editor.current?.contains(at.commonAncestorContainer)) {
          window.getSelection()?.removeAllRanges();
          window.getSelection()?.addRange(at);
        }
        onFocus?.();
      }}
      onBlur={changedSelection}
      onPaste={(event) => {
        event.preventDefault();
        if (!editor.current) return;
        const text = event.clipboardData.getData("text/plain");
        applyNoteEditorCommand(
          editor.current,
          "insertText",
          undefined,
          text,
          saveSelection(editor.current),
        );
        changed();
      }}
    />
  );

  function changedSelection() {
    if (editor.current) range.current = saveSelection(editor.current) ?? range.current;
  }
}
