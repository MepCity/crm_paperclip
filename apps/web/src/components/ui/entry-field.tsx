"use client";

import "./entry-field.css";

import { type KeyboardEvent, type ReactNode, useEffect, useId, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { Icons } from "./icon";

export interface EntryFieldProps {
  name: string;
  label: string;
  type?: "text" | "email" | "password";
  autoComplete: string;
  description?: ReactNode;
  placeholder?: string;
  error?: string | null;
  /** Called with every edit, for example to take an error away while it is being corrected. */
  onEdit?: () => void;
  /** Hides a shown password again, as a form does when it is sent. */
  concealed?: boolean;
  id?: string;
  testId?: string;
}

/**
 * Label, native input, hint and error. The browser keeps the value: what a password manager filled
 * in before the page's scripts loaded is still there and is read when the form is sent.
 */
export function EntryField({
  name,
  label,
  type = "text",
  autoComplete,
  description,
  placeholder,
  error,
  onEdit,
  concealed = false,
  id,
  testId,
}: EntryFieldProps) {
  const t = useUiTranslations();
  const generated = useId();
  const inputId = id ?? generated;
  const isPassword = type === "password";
  const [shown, setShown] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  useEffect(() => {
    if (concealed) setShown(false);
  }, [concealed]);

  function readCapsLock(event: KeyboardEvent<HTMLInputElement>) {
    // Autofill sends key events without modifier state.
    if (typeof event.getModifierState === "function")
      setCapsLock(event.getModifierState("CapsLock"));
  }

  const describedBy = [description && `${inputId}-hint`, error && `${inputId}-error`]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="entry-field">
      <label htmlFor={inputId}>{label}</label>
      <div className="entry-field-frame" data-invalid={error ? "" : undefined}>
        <input
          id={inputId}
          name={name}
          type={isPassword && shown ? "text" : type}
          autoComplete={autoComplete}
          autoCapitalize={autoComplete === "name" ? "words" : "none"}
          autoCorrect="off"
          spellCheck={false}
          placeholder={placeholder}
          aria-required="true"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          data-testid={testId}
          onChange={onEdit}
          {...(isPassword
            ? { onKeyDown: readCapsLock, onKeyUp: readCapsLock, onBlur: () => setCapsLock(false) }
            : {})}
        />
        {isPassword && (
          // The name is text, not aria-label: a lookup by the label of the field finds only the field.
          <button
            type="button"
            className="entry-field-toggle"
            aria-controls={inputId}
            title={t(shown ? "app.auth.hidePassword" : "app.auth.showPassword")}
            onClick={() => setShown((value) => !value)}
          >
            {shown ? <Icons.eyeOff aria-hidden /> : <Icons.eye aria-hidden />}
            <span className="sr-only">
              {t(shown ? "app.auth.hidePassword" : "app.auth.showPassword")}
            </span>
          </button>
        )}
      </div>
      {description && (
        <p id={`${inputId}-hint`} className="entry-field-note">
          {description}
        </p>
      )}
      {error && (
        <p id={`${inputId}-error`} className="entry-field-error">
          {error}
        </p>
      )}
      {isPassword && (
        <p role="status" className="entry-field-caps">
          {capsLock ? t("app.auth.capsLock") : ""}
        </p>
      )}
    </div>
  );
}
