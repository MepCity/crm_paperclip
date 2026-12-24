"use client";

import { mergeToken } from "@crm/core/mail/merge";
import type { RefObject } from "react";

/** Code or plain text; fields that do not exist stand on red ground behind the words. */
export function SourceField({
  label,
  value,
  unknown,
  input,
  onChange,
  onTyped,
}: {
  label: string;
  value: string;
  /** `Module.Field` of the fields to mark. */
  unknown: readonly string[];
  input: RefObject<HTMLTextAreaElement | null>;
  onChange: (value: string) => void;
  onTyped: (text: string) => void;
}) {
  const tokens = new Set(
    unknown.map((path) => {
      const [source = "", field = ""] = path.split(".");
      return mergeToken(source, field);
    }),
  );
  const box =
    "col-start-1 row-start-1 min-h-[60vh] w-full p-5 font-mono text-sm break-words whitespace-pre-wrap";
  return (
    <div className="mt-4 grid border border-border bg-surface shadow-sm focus-within:ring-2 focus-within:ring-primary">
      {/* The same words under the field: they carry the marks and give it its height. */}
      <pre aria-hidden className={`${box} text-transparent`}>
        {value.split(/(\$\{[^}]*\})/).map((part, at) =>
          tokens.has(part) ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: a part is its position.
            <mark key={at} className="bg-danger/25 text-transparent" data-unknown-field>
              {part}
            </mark>
          ) : (
            part
          ),
        )}
        {"\n"}
      </pre>
      <textarea
        ref={input}
        aria-label={label}
        spellCheck={false}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          const { data } = event.nativeEvent as InputEvent;
          if (data) onTyped(data);
        }}
        className={`${box} resize-none overflow-hidden bg-transparent text-text outline-none`}
      />
    </div>
  );
}
