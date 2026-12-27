"use client";

import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  formatRecipientList,
  type ParsedRecipient,
  parseRecipientList,
} from "../../../../../../packages/core/src/mail/recipient-list";

export function ComposeRecipients({
  label,
  initial,
  disabled,
  onChange,
  inputRef,
}: {
  label: string;
  initial: string;
  disabled: boolean;
  onChange: (value: string) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const t = useUiTranslations();
  const inputId = useId();
  const errorId = useId();
  const [entry, setEntry] = useState(() => {
    const parsed = parseRecipientList(initial);
    return { recipients: parsed.recipients, text: parsed.invalid.join("; ") };
  });
  const ownInput = useRef<HTMLInputElement>(null);
  const invalid = parseRecipientList(entry.text).invalid.length > 0;

  function write(recipients: ParsedRecipient[], text: string) {
    setEntry({ recipients, text });
    onChange([formatRecipientList(recipients), text].filter(Boolean).join("; "));
  }

  function commit(text: string) {
    const parsed = parseRecipientList(text);
    if (parsed.recipients.length === 0) {
      if (text !== entry.text) write(entry.recipients, parsed.invalid.join("; "));
      return;
    }
    const combined = parseRecipientList(
      formatRecipientList([...entry.recipients, ...parsed.recipients]),
    );
    write(combined.recipients, parsed.invalid.join("; "));
  }

  function edit(text: string) {
    const parsed = parseRecipientList(text);
    if (parsed.recipients.length > 1 || (parsed.recipients.length && /[,;]\s*$/.test(text))) {
      commit(text);
    } else {
      write(entry.recipients, text);
    }
  }

  return (
    <div className="mail-compose-recipient-field">
      <label htmlFor={inputId}>{label}</label>
      <div className="mail-compose-addresses">
        {entry.recipients.length > 0 && (
          <ul
            aria-label={t("modules.emails.recipientsOf", { field: label })}
            className="mail-compose-chips"
          >
            {entry.recipients.map(({ address, name }) => (
              <li
                key={address}
                className="mail-compose-chip"
                title={name ? `${name} <${address}>` : address}
              >
                <span className="mail-compose-chip-avatar" aria-hidden>
                  <Icons.userRound className="size-3" />
                </span>
                <span className="truncate">{name || address}</span>
                <Button
                  variant="icon"
                  size="compact"
                  className="mail-compose-remove-recipient"
                  aria-label={t("modules.emails.removeRecipient", { field: label, address })}
                  isDisabled={disabled}
                  onPress={() => {
                    write(
                      entry.recipients.filter((item) => item.address !== address),
                      entry.text,
                    );
                    ownInput.current?.focus();
                  }}
                >
                  <Icons.close className="size-3" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <input
          id={inputId}
          ref={(input) => {
            ownInput.current = input;
            if (inputRef) inputRef.current = input;
          }}
          className="mail-compose-input"
          value={entry.text}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(event) => edit(event.target.value)}
          onBlur={() => commit(entry.text)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              commit(entry.text);
            }
          }}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData("text/plain");
            if (!/[\r\n]/.test(pasted)) return;
            event.preventDefault();
            const { selectionStart, selectionEnd } = event.currentTarget;
            commit(
              `${entry.text.slice(0, selectionStart ?? 0)}${pasted}${entry.text.slice(selectionEnd ?? entry.text.length)}`,
            );
          }}
        />
        {invalid && (
          <span id={errorId} className="mail-compose-address-error">
            {t("modules.emails.enterValidEmail")}
          </span>
        )}
      </div>
    </div>
  );
}
