"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, DialogTrigger } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState, ReportError } from "@/lib/action";

export function RemoveMemberButton({
  name,
  waitingMail = 0,
  onRemove,
  report,
}: {
  name: string;
  /** E-mails of this member that wait to be sent, and will not be. */
  waitingMail?: number;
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
        details={
          <div className="mb-4 space-y-2 text-sm text-text-muted">
            <p>{t("access.members.removeMail")}</p>
            {waitingMail > 0 ? (
              <p className="font-semibold text-danger">
                {t("access.members.removeWaiting", { count: waitingMail })}
              </p>
            ) : null}
          </div>
        }
        onConfirm={async () => {
          report(null);
          const result = await onRemove();
          if (result.status === "error") {
            report(result.message);
            return;
          }
          if (result.status === "success" && result.message) {
            toast({ variant: "info", title: result.message, persistent: true });
          }
          router.refresh();
        }}
      />
    </DialogTrigger>
  );
}
