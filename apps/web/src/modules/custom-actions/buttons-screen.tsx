"use client";

import type { CustomButton } from "@crm/core/custom-actions";
import { MAX_BUTTONS } from "@crm/core/custom-actions/limits";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import { orgBasePath } from "@/lib/crm-paths";
import { ModuleFrame } from "@/modules/settings-modules/module-frame";
import { ActionTable } from "./action-table";
import { LastModified, ProfileNames } from "./form-parts";
import type { ActionResult, ButtonSettingsData } from "./port";
import { useRelatedListChoices } from "./related-list-choices";
import { useActionForm } from "./use-action-form";

export const buttonsPath = (orgSlug: string, module: string) =>
  `${orgBasePath(orgSlug)}/settings/modules/${encodeURIComponent(module)}/buttons`;

/** The buttons an administrator gives to the pages of one module. */
export function ButtonsScreen({
  orgSlug,
  module,
  data,
  buttons,
  remove,
}: {
  orgSlug: string;
  module: string;
  data: ButtonSettingsData;
  buttons: readonly CustomButton[];
  remove: (id: string) => Promise<ActionResult>;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const removal = useActionForm();
  const relatedLists = useRelatedListChoices(module);
  const [deleting, setDeleting] = useState<CustomButton | null>(null);
  const full = buttons.length >= MAX_BUTTONS;
  const base = buttonsPath(orgSlug, module);
  const placeOf = ({ place, relatedList }: CustomButton) => {
    const name = t(`customActions.buttons.places.${place}`);
    const list = relatedLists.find(({ id }) => id === relatedList)?.label ?? relatedList;
    return list ? `${name}: ${list}` : name;
  };

  const actionOf = ({ action, webTabId, functionId, kioskId, componentId }: CustomButton) => {
    const name = t(`customActions.buttons.actions.${action}`);
    // People who may not choose a function do not learn its name.
    if (action === "url" || (action === "function" && !data.functions)) return name;
    const [list, target] = {
      webTab: [data.webTabs, webTabId] as const,
      function: [data.functions ?? [], functionId] as const,
      kiosk: [data.kiosks, kioskId] as const,
      component: [data.components, componentId] as const,
    }[action];
    const found = list.find(({ id }) => id === target)?.name;
    return `${name}: ${found ?? t(`customActions.buttons.gone.${action}`)}`;
  };

  return (
    <ModuleFrame orgSlug={orgSlug} module={module} page="buttons">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <div className="max-w-3xl space-y-1 text-sm text-text-muted">
          <p>{t("customActions.buttons.intro")}</p>
          {full ? <p>{t("customActions.buttons.limit", { max: MAX_BUTTONS })}</p> : null}
        </div>
        <Button isDisabled={full} onPress={() => router.push(`${base}/create`)}>
          {t("customActions.buttons.create")}
        </Button>
      </div>
      {buttons.length ? (
        <ActionTable
          columns={[
            t("customActions.buttons.name"),
            t("customActions.description"),
            t("customActions.buttons.action"),
            t("customActions.buttons.place"),
            t("customActions.allowedProfiles"),
            t("customActions.lastModified"),
          ]}
          rows={buttons.map((button) => ({
            id: button.id,
            name: button.name,
            cells: [
              button.description,
              actionOf(button),
              placeOf(button),
              <ProfileNames key="profiles" data={data} ids={button.profileIds} />,
              <LastModified
                key="changed"
                data={data}
                by={button.updatedBy}
                at={button.updatedAt}
              />,
            ],
          }))}
          busy={removal.busy}
          onEdit={(id) => router.push(`${base}/${id}`)}
          onDelete={(id) => {
            removal.clear();
            setDeleting(buttons.find((button) => button.id === id) ?? null);
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("customActions.deleteTitle", { name: deleting.name })}
          message={t("customActions.buttons.deleteMessage")}
          confirmLabel={t("customActions.delete")}
          cancelLabel={t("common.actions.cancel")}
          busy={removal.busy}
          errorMessage={removal.general}
          onConfirm={async () => {
            if (await removal.run(() => remove(deleting.id))) setDeleting(null);
          }}
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
        />
      ) : null}
    </ModuleFrame>
  );
}
