"use client";

import type { GrantableAccess } from "@crm/core/access";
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
  byUser: Readonly<
    Record<
      string,
      { profileId: string; roleId: string; isOwner: boolean; reportsTo?: string | null }
    >
  >;
  /** Whether managers decide who is below whom; until then only administrators set them. */
  reporting?: boolean;
  /** What a viewer who is no administrator may hand out and whom they may change. */
  grantable?: GrantableAccess;
};

const NOBODY = "nobody";

/** The choices of a picker: what may be handed out, and what the person has now. */
function choices<T extends { id: string }>(
  items: readonly T[],
  allowed: readonly string[] | undefined,
  current: string | undefined,
): readonly T[] {
  return allowed ? items.filter(({ id }) => id === current || allowed.includes(id)) : items;
}

/** Profile and access-role pickers of one member (ADR 0017 §9); admin only. */
export function MemberAccessPickers({
  access,
  userId,
  name,
  report,
  showLabels = false,
  managers,
}: {
  access: MemberAccessInfo;
  userId: string;
  name: string;
  report: (message: string | null) => void;
  showLabels?: boolean;
  /** Everybody the member can report to; without it the manager is not offered. */
  managers?: readonly { id: string; name: string }[];
}) {
  const router = useRouter();
  const t = useUiTranslations();
  const current = access.byUser[userId];
  const [profileId, setProfileId] = useState(current?.profileId ?? "");
  const [roleId, setRoleId] = useState(current?.roleId ?? "");
  const [reportsTo, setReportsTo] = useState(current?.reportsTo ?? NOBODY);
  const locked = current?.isOwner ?? false;

  async function change(next: { profileId?: string; roleId?: string; reportsTo?: string | null }) {
    report(null);
    try {
      await createAccessClient(access.orgSlug).setMemberAccess(userId, next);
      router.refresh();
    } catch (error) {
      report(errorText(error, t));
      setProfileId(current?.profileId ?? "");
      setRoleId(current?.roleId ?? "");
      setReportsTo(current?.reportsTo ?? NOBODY);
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
          items={choices(access.profiles, access.grantable?.profileIds, current?.profileId)}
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
          items={choices(access.roles, access.grantable?.roleIds, current?.roleId)}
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
      {(access.reporting || !access.grantable) && managers ? (
        <div className="flex flex-col gap-1">
          {showLabels ? (
            <span aria-hidden="true" className="text-sm text-text-muted">
              {t("access.users.reportsTo")}
            </span>
          ) : null}
          <Select
            label={t("access.users.reportsToOf", { name })}
            hideLabel
            items={[{ id: NOBODY, name: t("access.users.nobody") }, ...managers]}
            selectedKey={reportsTo}
            onSelectionChange={(key) => {
              setReportsTo(String(key));
              void change({ reportsTo: key === NOBODY ? null : String(key) });
            }}
          >
            {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
          </Select>
        </div>
      ) : null}
    </>
  );
}
