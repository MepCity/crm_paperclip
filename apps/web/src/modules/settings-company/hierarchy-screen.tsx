"use client";

import type { HierarchyEffect, HierarchyPreference, HierarchySettings } from "@crm/core/access";
import { formatDateTime } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { RadioGroup } from "@/components/ui/radio-group";
import { useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";
import type { ActionState } from "@/lib/action";
import { useFormat } from "@/lib/format-context";
import { CompanyTabs } from "./company-tabs";

/** Whether roles or managers decide whose records people see. */
export function HierarchyScreen({
  orgSlug,
  preference,
  administrator,
  onPreview,
  onSave,
}: {
  orgSlug: string;
  /** `updatedBy`: the name of the person; null when nobody has set it, or that person is gone. */
  preference: HierarchyPreference;
  /** Only administrators choose. */
  administrator: boolean;
  onPreview(input: HierarchySettings): Promise<ActionState & { effect?: HierarchyEffect }>;
  /** `agreed`: `version` of the effect that was shown. */
  onSave(input: HierarchySettings, agreed: number): Promise<ActionState>;
}) {
  const t = useUiTranslations();
  const copy = useSettingsLabel();
  const format = useFormat();
  const router = useRouter();
  const [kind, setKind] = useState(preference.kind);
  const [unmanaged, setUnmanaged] = useState(preference.unmanaged);
  const [effect, setEffect] = useState<HierarchyEffect | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const changed =
    kind !== preference.kind || (kind === "reporting" && unmanaged !== preference.unmanaged);
  const failed = (result: ActionState | null) =>
    setFailure(result?.status === "error" ? result.message : t("settings.saveError"));

  async function preview() {
    setFailure(null);
    setPending(true);
    const result = await onPreview({ kind, unmanaged }).catch(() => null);
    setPending(false);
    if (result?.status === "success" && result.effect) setEffect(result.effect);
    else failed(result);
  }
  async function save({ version }: HierarchyEffect) {
    setPending(true);
    const result = await onSave({ kind, unmanaged }, version).catch(() => null);
    setPending(false);
    setEffect(null);
    if (result?.status === "success") router.refresh();
    else failed(result);
  }

  return (
    <div className="rounded-lg border border-border bg-surface shadow-xs">
      <CompanyTabs orgSlug={orgSlug} active="Hierarchy Preference" />
      <div className="flex max-w-4xl flex-col items-start gap-5 p-6">
        <h2 className="text-xl font-semibold text-text">{copy("Hierarchy Preference")}</h2>
        <RadioGroup
          label={t("settings.hierarchy.choose")}
          value={kind}
          isDisabled={!administrator}
          onChange={(value) => {
            setFailure(null);
            setKind(value === "reporting" ? "reporting" : "roles");
          }}
          options={(["roles", "reporting"] as const).map((value) => ({
            value,
            label: t(`settings.hierarchy.${value}`),
            description: t(`settings.hierarchy.${value}Help`),
          }))}
        />
        {kind === "reporting" && (
          <RadioGroup
            label={t("settings.hierarchy.unmanaged")}
            description={t("settings.hierarchy.unmanagedHelp")}
            value={unmanaged}
            isDisabled={!administrator}
            onChange={(value) => {
              setFailure(null);
              setUnmanaged(value === "superiors" ? "superiors" : "administrators");
            }}
            options={(["administrators", "superiors"] as const).map((value) => ({
              value,
              label: t(`settings.hierarchy.${value}`),
            }))}
          />
        )}
        {preference.updatedAt && (
          <p className="text-sm text-text-muted">
            {t("settings.hierarchy.changedBy", {
              name: preference.updatedBy ?? "-",
              time: formatDateTime(preference.updatedAt, format),
            })}
          </p>
        )}
        {failure && <Alert variant="danger">{failure}</Alert>}
        {administrator ? (
          <Button isPending={pending && !effect} isDisabled={!changed} onPress={preview}>
            {t("common.actions.save")}
          </Button>
        ) : (
          <p className="text-sm text-text-muted">{t("settings.hierarchy.administratorsOnly")}</p>
        )}
      </div>
      {effect && (
        <ConfirmDialog
          isOpen
          title={t(`settings.hierarchy.confirm.${kind}`)}
          message={t(`settings.hierarchy.confirm.${kind}Text`)}
          details={<Effect effect={effect} kind={kind} />}
          confirmLabel={t("settings.hierarchy.confirm.change")}
          cancelLabel={t("common.actions.cancel")}
          busy={pending}
          onOpenChange={(open) => !open && setEffect(null)}
          onConfirm={() => save(effect)}
        />
      )}
    </div>
  );
}

const SHOWN = 8;

function Effect({ effect, kind }: { effect: HierarchyEffect; kind: HierarchySettings["kind"] }) {
  const t = useUiTranslations();
  const { changed, unmanaged, named } = effect;
  const more = (count: number) =>
    count > SHOWN && <li>{t("settings.hierarchy.confirm.more", { count: count - SHOWN })}</li>;
  return (
    <div className="mb-4 max-h-80 space-y-3 overflow-auto text-sm">
      {changed.length ? (
        <>
          <p>{t("settings.hierarchy.confirm.changed", { count: changed.length })}</p>
          <ul className="list-disc pl-5">
            {changed.slice(0, SHOWN).map(({ userId, name, before, after, lost }) => (
              <li key={userId}>
                {t("settings.hierarchy.confirm.person", { name, before, after })}{" "}
                {lost > 0 && t("settings.hierarchy.confirm.lost", { count: lost })}
              </li>
            ))}
            {more(changed.length)}
          </ul>
        </>
      ) : (
        <p>{t("settings.hierarchy.confirm.unchanged")}</p>
      )}
      {kind === "reporting" && unmanaged.length > 0 && (
        <>
          <p className="font-semibold">
            {t("settings.hierarchy.confirm.unmanaged", { count: unmanaged.length })}
          </p>
          <ul className="list-disc pl-5">
            {unmanaged.slice(0, SHOWN).map(({ userId, name }) => (
              <li key={userId}>{name}</li>
            ))}
            {more(unmanaged.length)}
          </ul>
        </>
      )}
      {named > 0 && <p>{t("settings.hierarchy.confirm.named", { count: named })}</p>}
      <p className="text-text-muted">{t("settings.hierarchy.confirm.kept")}</p>
    </div>
  );
}
