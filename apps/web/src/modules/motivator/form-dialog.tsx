"use client";

import type { MotivatorSetup } from "@crm/core/motivator";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER } from "@/modules/functions/shared";
import { Problem } from "./shared";

/** A form in a window: saves, or says what is wrong and stays open. */
export function FormDialog({
  title,
  places,
  ready = true,
  onSave,
  onClose,
  onSaved,
  children,
}: {
  title: string;
  /** Names of the parts of the form, for what the server refuses. */
  places: Readonly<Record<string, string>>;
  ready?: boolean;
  onSave: () => Promise<Result<MotivatorSetup>>;
  onClose: () => void;
  onSaved: (setup: MotivatorSetup) => void;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  return (
    <DialogFrame title={title} onClose={onClose}>
      {children}
      <Problem result={result} places={places} />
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
          {t("motivator.form.save")}
        </Button>
      </div>
    </DialogFrame>
  );
}
