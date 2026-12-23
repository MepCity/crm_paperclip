"use client";

import { type ReactNode, useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Form, SubmitButton } from "@/components/ui/form";
import { Select, SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import type { InvitationActionState } from "./invitation-state";
import { MEMBER_ROLES, translatedRoleLabel } from "./roles";

export type CreateInvitationAction = (
  previous: InvitationActionState,
  formData: FormData,
) => Promise<InvitationActionState>;

const initialInvitationState: InvitationActionState = { status: "idle" };

export type AccessChoice = { id: string; name: string };
export type InviteAccessOptions = {
  profiles: readonly AccessChoice[];
  roles: readonly AccessChoice[];
};

export function InviteMemberDialog({
  action,
  accessOptions,
  trigger,
}: {
  action: CreateInvitationAction;
  accessOptions?: InviteAccessOptions;
  /** Replaces the default "Invite member" button (the Users page uses a "New User" split). */
  trigger?: ReactNode;
}) {
  const t = useUiTranslations();
  return (
    <DialogTrigger>
      {trigger ?? <Button>{t("access.members.inviteMember")}</Button>}
      <Dialog title={t("access.members.inviteMember")}>
        {({ close }) => (
          <InviteMemberForm action={action} onClose={close} accessOptions={accessOptions} />
        )}
      </Dialog>
    </DialogTrigger>
  );
}

function InviteMemberForm({
  action,
  onClose,
  accessOptions,
}: {
  action: CreateInvitationAction;
  onClose: () => void;
  accessOptions?: InviteAccessOptions;
}) {
  const t = useUiTranslations();
  const [state, formAction] = useActionState(action, initialInvitationState);

  if (state.status === "success") {
    return <InvitationLink inviteUrl={state.inviteUrl} onClose={onClose} />;
  }

  const actionState: ActionState = state;
  const defaultChoice: AccessChoice = { id: "default", name: t("access.members.default") };

  return (
    <Form action={formAction} actionState={actionState} validationBehavior="aria">
      <TextField
        name="email"
        label={t("access.common.email")}
        type="email"
        isRequired
        autoComplete="email"
      />
      <Select
        name="role"
        label={t("access.common.role")}
        items={MEMBER_ROLES}
        defaultSelectedKey="member"
        isRequired
      >
        {(item) => <SelectItem id={item.id}>{translatedRoleLabel(item.id, t)}</SelectItem>}
      </Select>
      {accessOptions ? (
        <>
          <Select
            name="profileId"
            label={t("access.common.profile")}
            items={[defaultChoice, ...accessOptions.profiles]}
            defaultSelectedKey="default"
          >
            {(item) => <SelectItem id={item.id}>{accessName(item.name, t)}</SelectItem>}
          </Select>
          <Select
            name="accessRoleId"
            label={t("access.members.accessRole")}
            items={[defaultChoice, ...accessOptions.roles]}
            defaultSelectedKey="default"
          >
            {(item) => <SelectItem id={item.id}>{accessName(item.name, t)}</SelectItem>}
          </Select>
        </>
      ) : null}
      <SubmitButton>{t("access.members.createInvitation")}</SubmitButton>
    </Form>
  );
}

function InvitationLink({ inviteUrl, onClose }: { inviteUrl: string; onClose: () => void }) {
  const t = useUiTranslations();
  const [copied, setCopied] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      <p className="break-all text-sm text-text">{inviteUrl}</p>
      <Button
        variant="secondary"
        onPress={() => {
          void navigator.clipboard.writeText(inviteUrl).then(() => setCopied(true));
        }}
      >
        {copied ? t("access.members.copied") : t("access.members.copyLink")}
      </Button>
      <p className="text-sm text-text-muted">{t("access.members.linkOnce")}</p>
      <Button variant="ghost" onPress={onClose}>
        {t("common.actions.close")}
      </Button>
    </div>
  );
}
