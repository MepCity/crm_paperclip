"use client";

import { PARTNER_LIMITS } from "@crm/core/partners/model";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER } from "@/modules/functions/shared";

const CODES = [
  "required",
  "tooLong",
  "tooMany",
  "taken",
  "target",
  "order",
  "number",
  "gone",
  "limit",
  "current_user",
  "masked",
] as const;

/** What the server refused; `place` names the part of the form a path is about. */
export function Problem({
  result,
  place,
}: {
  result: Result<unknown> | null;
  place?: (path: string) => string | undefined;
}) {
  const t = useUiTranslations();
  if (!result || result.ok) return null;
  const lines = Object.entries(result.fields).flatMap(([path, codes]) =>
    [...new Set(codes)].map((code) => {
      const text = t(`partners.program.problem.${CODES.find((one) => one === code) ?? "invalid"}`, {
        count: PARTNER_LIMITS.companies,
      });
      const where = place?.(path);
      return where ? `${where}: ${text}` : text;
    }),
  );
  return (
    <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
      {lines.length
        ? lines.map((line) => <p key={line}>{line}</p>)
        : (result.message ?? t("common.error"))}
    </div>
  );
}

/** A form in a window: saves, or says what is wrong and stays open. */
export function FormDialog<T>({
  title,
  confirm,
  ready = true,
  place,
  onSave,
  onClose,
  onSaved,
  children,
}: {
  title: string;
  confirm: string;
  ready?: boolean;
  place?: (path: string) => string | undefined;
  onSave: () => Promise<Result<T>>;
  onClose: () => void;
  onSaved: (value: T) => void;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result<T> | null>(null);
  return (
    <DialogFrame title={title} onClose={onClose}>
      {children}
      <Problem result={result} place={place} />
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onPress={onClose}>
          {t("common.actions.cancel")}
        </Button>
        <Button
          isDisabled={!ready}
          isPending={pending}
          onPress={async () => {
            setPending(true);
            const answer = await onSave().catch(() => NO_ANSWER);
            setPending(false);
            setResult(answer);
            if (answer.ok) onSaved(answer.value);
          }}
        >
          {confirm}
        </Button>
      </div>
    </DialogFrame>
  );
}
