"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";

export type RemoveSecondFactorAction = (userId: string) => Promise<ActionState>;

/** For a person who lost the phone and the recovery codes. */
export function RemoveSecondFactorButton({
  userId,
  name,
  action,
}: {
  userId: string;
  name: string;
  action: RemoveSecondFactorAction;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setProblem(null);
    const result = await action(userId).catch(
      (): ActionState => ({ status: "error", message: t("common.error") }),
    );
    setBusy(false);
    if (result.status === "error") {
      setProblem(result.message);
      throw new Error(result.message);
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        aria-label={t("security.remove.title", { name })}
        onPress={() => {
          setProblem(null);
          setOpen(true);
        }}
      >
        {t("security.remove.button")}
      </Button>
      <ConfirmDialog
        tone="danger"
        isOpen={open}
        onOpenChange={setOpen}
        title={t("security.remove.title", { name })}
        message={t("security.remove.text", { name })}
        confirmLabel={t("security.remove.button")}
        cancelLabel={t("common.actions.cancel")}
        busy={busy}
        errorMessage={problem}
        onConfirm={remove}
      />
    </>
  );
}
