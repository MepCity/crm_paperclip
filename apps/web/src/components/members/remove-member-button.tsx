"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, DialogTrigger } from "@/components/ui/dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState, ReportError } from "@/lib/action";

export function RemoveMemberButton({
  name,
  onRemove,
  report,
}: {
  name: string;
  onRemove: () => Promise<ActionState>;
  report: ReportError;
}) {
  const router = useRouter();
  const t = useUiTranslations();

  return (
    <DialogTrigger>
      <Button variant="ghost" size="sm" aria-label={t("access.members.removeUser", { name })}>
        {t("access.common.remove")}
      </Button>
      <ConfirmDialog
        title={t("access.members.removeUser", { name })}
        message={t("access.members.removeMessage", { name })}
        confirmLabel={t("access.common.remove")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        onConfirm={async () => {
          report(null);
          const result = await onRemove();
          if (result.status === "error") {
            report(result.message);
            return;
          }
          router.refresh();
        }}
      />
    </DialogTrigger>
  );
}
