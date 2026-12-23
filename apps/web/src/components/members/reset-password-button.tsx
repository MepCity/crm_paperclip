"use client";

import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import { OneTimeLink } from "./one-time-link";

export type ResetLinkState =
  | { status: "success"; resetUrl: string }
  | { status: "error"; message: string };
export type CreateResetLinkAction = (userId: string) => Promise<ResetLinkState>;

/** Creates a one-time link the administrator hands over; the password itself is never seen here. */
export function ResetPasswordButton({
  userId,
  name,
  action,
}: {
  userId: string;
  name: string;
  action: CreateResetLinkAction;
}) {
  const t = useUiTranslations();
  return (
    <DialogTrigger>
      <Button
        variant="secondary"
        size="sm"
        aria-label={t("access.members.resetPasswordOf", { name })}
      >
        {t("access.members.resetPassword")}
      </Button>
      <Dialog title={t("access.members.resetPasswordOf", { name })}>
        {({ close }) => <ResetPassword userId={userId} name={name} action={action} close={close} />}
      </Dialog>
    </DialogTrigger>
  );
}

function ResetPassword({
  userId,
  name,
  action,
  close,
}: {
  userId: string;
  name: string;
  action: CreateResetLinkAction;
  close: () => void;
}) {
  const t = useUiTranslations();
  const [state, setState] = useState<ResetLinkState | null>(null);
  const [pending, start] = useTransition();

  if (state?.status === "success")
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text">{t("access.members.resetHandOver", { name })}</p>
        <OneTimeLink url={state.resetUrl} onClose={close} />
      </div>
    );
  return (
    <div className="flex flex-col gap-4">
      {state ? <Alert variant="danger">{state.message}</Alert> : null}
      <p className="text-sm text-text">{t("access.members.resetIntro", { name })}</p>
      <div className="flex justify-end gap-3">
        <Button variant="ghost" onPress={close}>
          {t("common.actions.cancel")}
        </Button>
        <Button
          isDisabled={pending}
          onPress={() =>
            start(async () => {
              setState(null);
              setState(
                await action(userId).catch(() => ({
                  status: "error" as const,
                  message: t("access.members.resetFailed"),
                })),
              );
            })
          }
        >
          {t("access.members.createResetLink")}
        </Button>
      </div>
    </div>
  );
}
