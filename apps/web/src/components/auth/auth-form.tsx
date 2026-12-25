"use client";

import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import type { AuthResult } from "@/lib/auth-client";
import { useScriptsReady } from "@/lib/use-scripts-ready";
import type { Translate } from "./validation";

/** Checks one value; answers in the language it is asked in. */
type Validator = (value: string, t: Translate, all: FormData) => string | null;

export interface FieldState {
  name: string;
  error: string | null;
  onEdit: () => void;
  /** True while the form is being sent. */
  concealed: boolean;
}

/**
 * The one form behaviour of the signed-out pages: checks before sending, names every wrong field
 * and moves to the first one, sends once, and stays busy until the next page is there.
 */
export function AuthForm({
  label,
  validators,
  submitLabel,
  onSend,
  onDone,
  focusOnRefusal,
  testId,
  submitTestId,
  errorTestId,
  children,
}: {
  label: string;
  /** In the order of the page. */
  validators: Record<string, Validator>;
  submitLabel: string;
  onSend: (data: FormData) => Promise<AuthResult>;
  onDone: (result: Extract<AuthResult, { ok: true }>) => void;
  /** Field to return to when the server refuses without naming one. */
  focusOnRefusal?: string;
  testId?: string;
  submitTestId?: string;
  errorTestId?: string;
  children: (field: (name: string) => FieldState) => ReactNode;
}) {
  const t = useUiTranslations();
  const ready = useScriptsReady();
  const form = useRef<HTMLFormElement>(null);
  const sending = useRef(false);
  const [isSending, setSending] = useState(false);
  const [isLeaving, startLeaving] = useTransition();
  // A failed check is kept as the check itself, so its text follows a change of language.
  const [failed, setFailed] = useState<Record<string, (t: Translate) => string | null>>({});
  const [refusal, setRefusal] = useState<string | null>(null);
  const busy = isSending || isLeaving;

  const language = useRef(t);
  useEffect(() => {
    if (language.current === t) return;
    language.current = t;
    // The server's answer was worded in the previous language.
    setRefusal(null);
  }, [t]);

  const focusField = useCallback((name: string | undefined) => {
    const field = name && form.current?.elements.namedItem(name);
    if (field instanceof HTMLElement) field.focus();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || busy) return;
    const data = new FormData(event.currentTarget);
    const wrong: typeof failed = {};
    for (const [name, validate] of Object.entries(validators)) {
      const value = String(data.get(name) ?? "");
      if (validate(value, t, data)) wrong[name] = (language) => validate(value, language, data);
    }
    setRefusal(null);
    setFailed(wrong);
    const first = Object.keys(wrong)[0];
    if (first) {
      focusField(first);
      return;
    }
    sending.current = true;
    setSending(true);
    let result: AuthResult;
    try {
      result = await onSend(data);
    } catch {
      result = { ok: false, message: t("app.auth.errors.network") };
    }
    sending.current = false;
    setSending(false);
    if (result.ok) {
      const done = result;
      startLeaving(() => onDone(done));
      return;
    }
    const named = Object.entries(result.fieldErrors ?? {}).filter(([name]) => name in validators);
    if (named.length > 0) {
      setFailed(Object.fromEntries(named.map(([name, texts]) => [name, () => texts.join(" ")])));
      focusField(Object.keys(validators).find((name) => named.some(([wrong]) => wrong === name)));
      return;
    }
    setRefusal(result.message);
    focusField(focusOnRefusal);
  }

  const field = (name: string): FieldState => ({
    name,
    error: failed[name]?.(t) ?? null,
    onEdit: () => {
      if (!failed[name]) return;
      const { [name]: _corrected, ...rest } = failed;
      setFailed(rest);
    },
    concealed: busy,
  });

  return (
    // POST, so that a form sent before the scripts are ready never puts a password in the address.
    <form
      ref={form}
      method="post"
      noValidate
      onSubmit={submit}
      aria-label={label}
      aria-busy={busy || undefined}
      data-testid={testId}
      className="auth-form"
    >
      {refusal && (
        <Alert variant="danger">
          <span data-testid={errorTestId}>{refusal}</span>
        </Alert>
      )}
      {children(field)}
      <Button
        type="submit"
        isPending={busy}
        isDisabled={!ready}
        className="auth-submit"
        data-testid={submitTestId}
      >
        {submitLabel}
      </Button>
    </form>
  );
}
