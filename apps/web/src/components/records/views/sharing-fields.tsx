"use client";

import type { ViewSharing } from "@crm/core/records";
import { useQuery } from "@tanstack/react-query";
import { MultiSelect } from "@/components/ui/multi-select";
import { RadioGroup } from "@/components/ui/radio-group";
import { accessNames } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { useClientRecordService, useOrgSlug } from "@/lib/api/client/provider";

/** Who sees a view: only its owner, everyone, or chosen users and roles. */
export function SharingFields({
  sharing,
  onChange,
  disabled,
}: {
  sharing: ViewSharing;
  onChange: (sharing: ViewSharing) => void;
  disabled?: boolean;
}) {
  const t = useUiTranslations();
  const orgSlug = useOrgSlug();
  const service = useClientRecordService();
  const subjects = useQuery({
    queryKey: ["view-share-subjects", orgSlug],
    queryFn: async () => (await service.listViewShareSubjects?.()) ?? { users: [], roles: [] },
    enabled: sharing.access === "selected",
  });
  const choices = (list: readonly { id: string; name: string }[] | undefined) =>
    (list ?? []).map(({ id, name }) => ({ id, label: name }));
  return (
    <div className="custom-view-section" data-testid="sharing-section">
      <span className="custom-view-section-title">{t("common.customViews.shareWithPrompt")}</span>
      <RadioGroup
        label={t("common.customViews.shareWithLabel")}
        orientation="horizontal"
        value={sharing.access}
        onChange={(access) => onChange({ ...sharing, access: access as ViewSharing["access"] })}
        isDisabled={disabled}
        options={[
          { value: "only_me", label: t("common.customViews.onlyMe") },
          { value: "everyone", label: t("common.customViews.everyone") },
          { value: "selected", label: t("common.customViews.selectedUsers") },
        ]}
      />
      {sharing.access === "selected" ? (
        <div className="flex flex-wrap gap-4">
          <MultiSelect
            variant="users"
            label={t("common.customViews.users")}
            placeholder={t("common.customViews.chooseUsers")}
            options={choices(subjects.data?.users)}
            value={sharing.userIds}
            onChange={(userIds) => onChange({ ...sharing, userIds })}
          />
          <MultiSelect
            label={t("common.customViews.roles")}
            placeholder={t("common.customViews.chooseRoles")}
            options={choices(accessNames(subjects.data?.roles ?? [], t))}
            value={sharing.roleIds}
            onChange={(roleIds) => onChange({ ...sharing, roleIds })}
          />
        </div>
      ) : null}
    </div>
  );
}
