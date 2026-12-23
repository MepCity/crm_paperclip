"use client";

import { useRef } from "react";
import { useUiTranslations } from "@/i18n/client-provider";

const lineClass = "font-mono text-sm leading-5";

/** A plain text editor with line numbers; Tab indents until Escape gives the key back. */
export function CodeEditor({
  label,
  value,
  badLine,
  onChange,
}: {
  /** Without it, the editor of a function. */
  label?: string;
  value: string;
  /** The line the last problem was in. */
  badLine?: number | null;
  onChange: (value: string) => void;
}) {
  const t = useUiTranslations();
  const numbers = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);
  const lines = value.split("\n").length;
  return (
    <div className="space-y-1">
      <div className="flex h-[28rem] overflow-hidden rounded-md border border-border focus-within:border-primary focus-within:ring-2 focus-within:ring-focus-ring">
        <div
          ref={numbers}
          aria-hidden="true"
          className={`${lineClass} w-12 shrink-0 select-none overflow-hidden bg-surface-hover py-3 pr-2 text-right text-text-muted`}
        >
          {Array.from({ length: lines }, (_, index) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: a line number is its own index
              key={index}
              className={badLine === index + 1 ? "bg-danger/10 font-semibold text-danger" : ""}
            >
              {index + 1}
            </div>
          ))}
          <div className="h-8" />
        </div>
        <textarea
          aria-label={label ?? t("functions.codeLabel")}
          aria-describedby="function-code-hint"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          className={`${lineClass} min-w-0 flex-1 resize-none bg-surface px-3 py-3 text-text outline-none`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onScroll={(event) => {
            if (numbers.current) numbers.current.scrollTop = event.currentTarget.scrollTop;
          }}
          onBlur={() => {
            leaving.current = false;
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") leaving.current = true;
            else if (event.key === "Tab" && !event.shiftKey && !leaving.current) {
              event.preventDefault();
              const area = event.currentTarget;
              // Goes through the browser, so that undo knows about it.
              area.setRangeText("  ", area.selectionStart, area.selectionEnd, "end");
              onChange(area.value);
            } else if (event.key !== "Shift") leaving.current = false;
          }}
        />
      </div>
      <p id="function-code-hint" className="text-sm text-text-muted">
        {t("functions.codeHint")}
      </p>
    </div>
  );
}
