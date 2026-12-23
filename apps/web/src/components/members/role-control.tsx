"use client";

import { useRouter } from "next/navigation";
import { startTransition, useActionState } from "react";
import { Select, SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";
import { type ActionState, initialActionState, type ReportError } from "@/lib/action";
import { MEMBER_ROLES, type MemberRole, translatedRoleLabel } from "./roles";

export type ChangeRoleAction = (
  userId: string,
  previous: ActionState,
  formData: FormData,
) => Promise<ActionState>;

export function RoleControl({
  userId,
  name,
  role,
  onChangeRole,
  report,
  mayGrantAdmin = true,
}: {
  userId: string;
  name: string;
  role: MemberRole;
  onChangeRole: ChangeRoleAction;
  report: ReportError;
  /** Only administrators make administrators. */
  mayGrantAdmin?: boolean;
}) {
  const router = useRouter();
  const t = useUiTranslations();
  const [, submit, pending] = useActionState(async (previous: ActionState, next: MemberRole) => {
    const formData = new FormData();
    formData.set("role", next);
    const result = await onChangeRole(userId, previous, formData);
    if (result.status === "error") report(result.message);
    else router.refresh();
    return result;
  }, initialActionState);

  return (
    <div className="min-w-0">
      <Select
        label={t("access.members.roleFor", { name })}
        hideLabel
        items={MEMBER_ROLES.filter(({ id }) => id === role || id !== "admin" || mayGrantAdmin)}
        selectedKey={role}
        isDisabled={pending}
        onSelectionChange={(key) => {
          if (key !== "admin" && key !== "member") return;
          if (key === role) return;
          report(null);
          // React Aria resolves the selection after the press handler returned, so
          // the async action has to open a transition itself or React warns and
          // never reports it as pending.
          startTransition(() => {
            submit(key);
          });
        }}
      >
        {(item) => <SelectItem id={item.id}>{translatedRoleLabel(item.id, t)}</SelectItem>}
      </Select>
    </div>
  );
}
