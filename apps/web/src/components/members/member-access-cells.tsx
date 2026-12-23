"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Select, SelectItem } from "@/components/ui/select";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { createAccessClient } from "@/modules/settings-access/api";
import { errorText } from "@/modules/settings-access/shared";

export type MemberAccessInfo = {
  orgSlug: string;
  profiles: readonly { id: string; name: string }[];
  roles: readonly { id: string; name: string }[];
  byUser: Readonly<Record<string, { profileId: string; roleId: string; isOwner: boolean }>>;
};

/** Profile and access-role pickers of one member (ADR 0017 §9); admin only. */
export function MemberAccessPickers({
  access,
  userId,
  name,
  report,
  showLabels = false,
}: {
  access: MemberAccessInfo;
  userId: string;
  name: string;
  report: (message: string | null) => void;
  showLabels?: boolean;
}) {
  const router = useRouter();
  const t = useUiTranslations();
  const current = access.byUser[userId];
  const [profileId, setProfileId] = useState(current?.profileId ?? "");
  const [roleId, setRoleId] = useState(current?.roleId ?? "");
  const locked = current?.isOwner ?? false;

  async function change(next: { profileId?: string; roleId?: string }) {
    report(null);
    try {
      await createAccessClient(access.orgSlug).setMemberAccess(userId, next);
      router.refresh();
    } catch (error) {
      report(errorText(error, t));
      setProfileId(current?.profileId ?? "");
      setRoleId(current?.roleId ?? "");
    }
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        {showLabels ? (
          <span aria-hidden="true" className="text-sm text-text-muted">
            {t("access.common.profile")}
          </span>
        ) : null}
        <Select
          label={t("access.members.profileOf", { name })}
          hideLabel
          items={access.profiles}
          selectedKey={profileId || null}
          isDisabled={locked}
          onSelectionChange={(key) => {
            setProfileId(String(key));
            void change({ profileId: String(key) });
          }}
        >
          {(item) => <SelectItem id={item.id}>{accessName(item.name, t)}</SelectItem>}
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        {showLabels ? (
          <span aria-hidden="true" className="text-sm text-text-muted">
            {t("access.common.role")}
          </span>
        ) : null}
        <Select
          label={t("access.members.accessRoleOf", { name })}
          hideLabel
          items={access.roles}
          selectedKey={roleId || null}
          isDisabled={locked}
          onSelectionChange={(key) => {
            setRoleId(String(key));
            void change({ roleId: String(key) });
          }}
        >
          {(item) => <SelectItem id={item.id}>{accessName(item.name, t)}</SelectItem>}
        </Select>
      </div>
    </>
  );
}
