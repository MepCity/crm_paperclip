"use client";

import { Check, Copy, Pencil, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass } from "@/modules/automation-rules/controls";
import type { Result } from "@/modules/functions/result";

const icon = "size-4";

export function ApiNameCell({
  name,
  rename,
}: {
  name: string;
  rename?: ((name: string) => Promise<Result<unknown>>) | undefined;
}) {
  const t = useUiTranslations();
  const note = useId();
  const problem = useId();
  const input = useRef<HTMLInputElement>(null);
  const pencil = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const saving = useRef(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const editing = draft !== null;

  useEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
    } else if (returnFocus.current) {
      pencil.current?.focus();
      returnFocus.current = false;
    }
  }, [editing]);

  const close = () => {
    returnFocus.current = true;
    setDraft(null);
    setError("");
  };
  const save = async () => {
    if (!rename || draft === null || saving.current) return;
    if (draft === name) {
      close();
      return;
    }
    saving.current = true;
    setPending(true);
    setError("");
    try {
      const result = await rename(draft);
      if (result.ok) close();
      else setError(result.message ?? t("developer.api.renameFailed"));
    } catch {
      setError(t("developer.api.renameFailed"));
    } finally {
      saving.current = false;
      setPending(false);
    }
  };

  return editing ? (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        if (!saving.current) close();
      }}
    >
      <div className="flex items-center gap-1.5">
        <input
          ref={input}
          className={`${controlClass} min-w-0 font-mono`}
          aria-label={t("developer.common.apiName")}
          aria-describedby={error ? `${note} ${problem}` : note}
          aria-invalid={Boolean(error)}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setError("");
          }}
          readOnly={pending}
          spellCheck={false}
          autoComplete="off"
        />
        <Button
          type="submit"
          variant="primary"
          size="compact"
          className="size-7 rounded-full!"
          aria-label={t("developer.common.save")}
          isDisabled={pending}
        >
          <Check className={icon} aria-hidden />
        </Button>
        <Button
          variant="secondary"
          size="compact"
          className="size-7 rounded-full!"
          aria-label={t("developer.common.cancel")}
          isDisabled={pending}
          onPress={close}
        >
          <X className={icon} aria-hidden />
        </Button>
      </div>
      <p id={note} className="mt-1 max-w-xs text-xs text-text-muted">
        {t("developer.api.renameNote")}
      </p>
      {error && (
        <p id={problem} role="alert" className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
    </form>
  ) : (
    <div className="group inline-flex min-h-8 max-w-full items-center gap-1 rounded-md border border-transparent px-2 hover:border-border focus-within:border-border">
      <span className="break-all font-mono text-sm">{name}</span>
      <div className="flex items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
        <Button
          variant="icon"
          size="compact"
          className="size-6"
          aria-label={t("developer.api.copyName", { name })}
          onPress={async () => {
            try {
              await navigator.clipboard.writeText(name);
              setCopied(t("developer.api.copiedName", { name }));
            } catch {
              setCopied(t("developer.api.copyNameFailed"));
            }
          }}
        >
          <Copy className={icon} aria-hidden />
        </Button>
        {rename && (
          <Button
            ref={pencil}
            variant="icon"
            size="compact"
            className="size-6"
            aria-label={t("developer.api.editName", { name })}
            onPress={() => {
              setCopied("");
              setDraft(name);
            }}
          >
            <Pencil className={icon} aria-hidden />
          </Button>
        )}
      </div>
      <span role="status" className="sr-only">
        {copied}
      </span>
    </div>
  );
}
