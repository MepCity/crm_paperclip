"use client";

import { sanitizeStickyNote } from "@crm/core/sticky-notes/model";
import { type Ref, useImperativeHandle, useRef } from "react";
import {
  applyNoteEditorCommand,
  saveSelection,
} from "@/components/records/notes/note-editor-commands";

const FOCUS_RETRY_MS = 20;
const FOCUS_RETRIES = 50;

export interface StickyEditorHandle {
  focus: () => void;
  command: (command: string, value?: string) => void;
}

/** The text of one note. `initial` fills it once; a new key takes a text from outside. */
export function StickyEditor({
  ref,
  label,
  placeholder,
  isEmpty,
  initial,
  onChange,
}: {
  ref?: Ref<StickyEditorHandle>;
  label: string;
  placeholder: string;
  isEmpty: boolean;
  initial: string;
  onChange: (html: string) => void;
}) {
  const editor = useRef<HTMLDivElement | null>(null);
  const range = useRef<Range | null>(null);
  const keep = () => {
    if (editor.current) range.current = saveSelection(editor.current) ?? range.current;
  };
  const changed = () => {
    if (!editor.current) return;
    onChange(sanitizeStickyNote(editor.current.innerHTML));
    keep();
  };
  // A menu or a list that closes keeps the focus for a moment longer.
  const focused = (then: (root: HTMLElement) => void, tries = FOCUS_RETRIES) => {
    const root = editor.current;
    if (!root) return;
    root.focus();
    if (document.activeElement !== root && tries > 0)
      setTimeout(() => focused(then, tries - 1), FOCUS_RETRY_MS);
    else then(root);
  };
  useImperativeHandle(ref, () => ({
    focus: () =>
      focused((root) => {
        if (range.current) return;
        window.getSelection()?.selectAllChildren(root);
        window.getSelection()?.collapseToEnd();
      }),
    command: (command, value) => {
      const at = range.current;
      focused((root) => {
        applyNoteEditorCommand(root, command, value, undefined, at);
        changed();
      });
    },
  }));
  return (
    <div className="relative min-h-0 flex-1 overflow-auto">
      {isEmpty ? (
        <span aria-hidden className="pointer-events-none absolute top-2 left-3 text-text-muted">
          {placeholder}
        </span>
      ) : null}
      {/* biome-ignore lint/a11y/useSemanticElements: rich text needs contentEditable. */}
      <div
        ref={(node) => {
          if (node && !editor.current) node.innerHTML = sanitizeStickyNote(initial);
          editor.current = node ?? editor.current;
        }}
        role="textbox"
        aria-label={label}
        aria-multiline="true"
        contentEditable
        suppressContentEditableWarning
        tabIndex={0}
        className="min-h-full px-3 py-2 text-md break-words text-text outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:pl-6"
        onInput={changed}
        onKeyUp={keep}
        onMouseUp={keep}
        onBlur={keep}
        onPaste={(event) => {
          event.preventDefault();
          if (!editor.current) return;
          applyNoteEditorCommand(
            editor.current,
            "insertText",
            undefined,
            event.clipboardData.getData("text/plain"),
            saveSelection(editor.current),
          );
          changed();
        }}
      />
    </div>
  );
}
