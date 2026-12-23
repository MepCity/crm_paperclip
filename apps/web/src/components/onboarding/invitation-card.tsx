"use client";

import { useActionState } from "react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Form, SubmitButton } from "@/components/ui/form";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { type ActionState, initialActionState } from "@/lib/action";

type AcceptAction = (previous: ActionState, formData: FormData) => Promise<ActionState>;

export type InvitationCardState =
  | { kind: "invalid" | "expired" | "revoked" | "accepted"; signedIn: boolean }
  | {
      kind: "signed-out";
      organizationName: string;
      email: string;
      signUpHref: string;
      signInHref: string;
    }
  | { kind: "match"; organizationName: string; action: AcceptAction }
  | { kind: "mismatch"; email: string };

const CLOSED_COPY = {
  invalid: "app.invite.invalid",
  expired: "app.invite.expired",
  revoked: "app.invite.revoked",
  accepted: "app.invite.accepted",
} as const;

export function InvitationCard({ state }: { state: InvitationCardState }) {
  const t = useUiTranslations();
  if ("signedIn" in state) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text">{t(CLOSED_COPY[state.kind])}</p>
        {state.kind === "accepted" ? null : (
          <p className="text-sm text-text-muted">{t("app.invite.askAgain")}</p>
        )}
        <div>
          {state.signedIn ? (
            <Link href="/">{t("app.invite.openCrm")}</Link>
          ) : (
            <Link href="/sign-in">{t("app.invite.signIn")}</Link>
          )}
        </div>
      </div>
    );
  }

  if (state.kind === "signed-out") {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text">{state.organizationName}</p>
        <p className="text-sm text-text-muted">{state.email}</p>
        <div className="flex gap-4">
          <Link href={state.signUpHref}>{t("app.invite.signUp")}</Link>
          <Link href={state.signInHref}>{t("app.invite.signIn")}</Link>
        </div>
      </div>
    );
  }

  if (state.kind === "match") {
    return <JoinOrganizationForm organizationName={state.organizationName} action={state.action} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text">{t("app.invite.sentTo", { email: state.email })}</p>
      <SignOutButton />
    </div>
  );
}

function JoinOrganizationForm({
  organizationName,
  action,
}: {
  organizationName: string;
  action: AcceptAction;
}) {
  const [actionState, formAction] = useActionState(action, initialActionState);
  const t = useUiTranslations();
  const label = t("app.invite.join", { organization: organizationName });
  return (
    <Form action={formAction} actionState={actionState} aria-label={label}>
      <SubmitButton>{label}</SubmitButton>
    </Form>
  );
}
