"use client";

import { sanitizeNoteHtml } from "@crm/core/records/note-html";
import { type ReactNode, type Ref, useImperativeHandle, useRef } from "react";
import {
  applyNoteEditorCommand,
  saveSelection,
} from "@/components/records/notes/note-editor-commands";

/** Shows links and lists as such; the app's base styles remove both. */
export const EMAIL_BODY_CLASS =
  "[&_a]:text-primary [&_a]:underline [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6";

export interface RichTextEditorHandle {
  command: (command: string, value?: string, text?: string) => void;
  /**
   * Puts cleaned markup at the caret, or at the end when the editor never had one. `typed` is
   * replaced when it stands right before the caret: the character that opened a picker.
   */
  insertHtml: (html: string, typed?: string) => void;
  replace: (html: string) => void;
}

/** The editable body of an email. It keeps its own markup; `initial` only fills it once. */
export function RichTextEditor({
  ref,
  label,
  initial,
  isDisabled = false,
  className,
  onChange,
  onTyped,
  onFocus,
}: {
  ref?: Ref<RichTextEditorHandle>;
  label: string;
  initial: string;
  isDisabled?: boolean;
  className?: string;
  onChange: (html: string) => void;
  onTyped?: (text: string) => void;
  onFocus?: () => void;
}): ReactNode {
  const editor = useRef<HTMLDivElement | null>(null);
  const range = useRef<Range | null>(null);

  const changed = () => {
    if (!editor.current) return;
    onChange(sanitizeNoteHtml(editor.current.innerHTML));
    range.current = saveSelection(editor.current) ?? range.current;
  };

  useImperativeHandle(ref, () => ({
    command(command, value, text) {
      if (!editor.current) return;
      applyNoteEditorCommand(editor.current, command, value, text, range.current);
      changed();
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
      const fragment = at.createContextualFragment(sanitizeNoteHtml(html));
      at.deleteContents();
      at.insertNode(fragment);
      at.collapse(false);
      onChange(sanitizeNoteHtml(root.innerHTML));
      range.current = at;
    },
    replace(html) {
      if (!editor.current) return;
      editor.current.innerHTML = sanitizeNoteHtml(html);
      range.current = null;
      changed();
    },
  }));

  return (
    // biome-ignore lint/a11y/useSemanticElements: rich text needs contentEditable.
    <div
      ref={(node) => {
        if (node && editor.current === null) node.innerHTML = sanitizeNoteHtml(initial);
        editor.current = node ?? editor.current;
      }}
      role="textbox"
      aria-label={label}
      aria-multiline="true"
      aria-disabled={isDisabled || undefined}
      contentEditable={!isDisabled}
      suppressContentEditableWarning
      tabIndex={0}
      className={`${EMAIL_BODY_CLASS} ${className ?? ""}`}
      onInput={(event) => {
        changed();
        const { data } = event.nativeEvent as InputEvent;
        if (data) onTyped?.(data);
      }}
      onKeyUp={changedSelection}
      onMouseUp={changedSelection}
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
