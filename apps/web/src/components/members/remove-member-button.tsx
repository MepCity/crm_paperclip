"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, DialogTrigger } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState, ReportError } from "@/lib/action";

export function RemoveMemberButton({
  name,
  waitingMail = 0,
  reports = 0,
  managers = [],
  manager = null,
  onRemove,
  report,
}: {
  name: string;
  /** E-mails of this member that wait to be sent, and will not be. */
  waitingMail?: number;
  /** How many people report to this member. */
  reports?: number;
  /** Who can become their manager. */
  managers?: readonly { id: string; name: string }[];
  /** The manager of this member, who is offered first. */
  manager?: string | null;
  /** `form` has the new manager of the reports as `reportsTo`. */
  onRemove: (form: FormData) => Promise<ActionState>;
  report: ReportError;
}) {
  const router = useRouter();
  const t = useUiTranslations();
  const [chosen, setChosen] = useState<string | null>(null);
  const next = chosen ?? manager ?? "";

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
            {reports > 0 ? (
              <label className="flex flex-col gap-1 text-text">
                {t("access.members.removeReports", { count: reports })}
                <select
                  className={controlClass}
                  value={next}
                  onChange={(event) => setChosen(event.target.value)}
                >
                  <option value="">{t("access.users.nobody")}</option>
                  {managers.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
        }
        onConfirm={async () => {
          report(null);
          const form = new FormData();
          form.set("reportsTo", next);
          const result = await onRemove(form);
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
