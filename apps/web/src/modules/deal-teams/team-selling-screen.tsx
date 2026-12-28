"use client";

import {
  DEAL_TEAM_LIMITS,
  type DealTeamSettings,
  type DealTeamSettingsInput,
  SPLIT_KINDS,
} from "@crm/core/records/deal-team";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { controlClass } from "@/components/records/deal-team/member-fields";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DecimalInput, type DecimalValue } from "@/components/ui/decimal-field";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { Problems } from "@/modules/scoring-rules/problems";
import { ModuleSubtabIntro } from "@/modules/settings-modules/module-subtab-intro";
import { ModuleTabs } from "@/modules/settings-modules/module-tabs";
import { saveTeamSelling, switchTeamSelling } from "./actions";
import { TeamSellingIllustration } from "./team-selling-illustration";

const panel = "space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs";
const EXAMPLES = ["manager", "engineer", "specialist"] as const;

interface RoleDraft {
  key: string;
  /** Absent until it is saved. */
  id?: string;
  name: string;
  active: boolean;
  revenue: DecimalValue;
  overlay: DecimalValue;
}

/** The setup of team selling and deal splits, below the tabs of Modules and Fields. */
export function TeamSellingScreen(props: Parameters<typeof TeamSelling>[0]) {
  return (
    <div className="rounded-lg border border-border bg-surface p-6 shadow-xs">
      <ModuleTabs orgSlug={props.orgSlug} current="team-selling" />
      <TeamSelling {...props} />
    </div>
  );
}

/** From the first visit on. */
function TeamSelling({
  orgSlug,
  settings,
  layouts,
}: {
  orgSlug: string;
  settings: DealTeamSettings | null;
  layouts: readonly { id: string; name: string }[];
}) {
  const t = useUiTranslations();
  const [started, setStarted] = useState(false);
  /** The change that was saved last; the form is a new one after it. */
  const [saved, setSaved] = useState<number | null>(null);
  if (!settings && !started)
    return (
      <section aria-label={t("dealTeams.title")}>
        <ModuleSubtabIntro title={t("dealTeams.emptyTitle")} />
        <div className="flex flex-col items-center text-center">
          <TeamSellingIllustration />
          <p className="mt-2 max-w-(--size-team-selling-copy) text-(length:--text-settings-body) leading-(--leading-settings-body) text-text">
            {t("dealTeams.emptyText")}
          </p>
          <Button className="mt-(--space-module-subtab-controls)" onPress={() => setStarted(true)}>
            {t("dealTeams.start")}
          </Button>
        </div>
      </section>
    );
  // A saved change starts the form again from what is stored.
  return (
    <>
      <ModuleSubtabIntro title={t("dealTeams.emptyTitle")} />
      <SetupForm
        key={settings?.revision ?? 0}
        {...{ orgSlug, settings, layouts }}
        isSaved={saved !== null && saved !== (settings?.revision ?? 0)}
        onSaved={() => setSaved(settings?.revision ?? 0)}
        onCancel={settings ? undefined : () => setStarted(false)}
      />
    </>
  );
}

function SetupForm({
  orgSlug,
  settings,
  layouts,
  isSaved,
  onSaved,
  onCancel,
}: {
  orgSlug: string;
  settings: DealTeamSettings | null;
  layouts: readonly { id: string; name: string }[];
  isSaved: boolean;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionState | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [layoutIds, setLayoutIds] = useState<readonly string[]>(
    settings?.layoutIds ?? layouts.slice(0, 1).map(({ id }) => id),
  );
  const [roles, setRoles] = useState<readonly RoleDraft[]>(
    settings?.roles.map((role) => ({ ...role, key: role.id })) ??
      EXAMPLES.map((example) => ({
        ...{ key: example, name: t(`dealTeams.examples.${example}`), active: true },
        ...{ revenue: 0, overlay: 0 },
      })),
  );
  const [splits, setSplits] = useState(settings?.splits ?? { revenue: false, overlay: false });
  const [preferred, setPreferred] = useState(settings?.preferred ?? false);
  const off = settings?.active === false;
  const setRole = (key: string, next: Partial<RoleDraft>) =>
    setRoles(roles.map((role) => (role.key === key ? { ...role, ...next } : role)));
  const move = (index: number, by: 1 | -1) => {
    const next = [...roles];
    const [taken] = next.splice(index, 1);
    if (taken) next.splice(index + by, 0, taken);
    setRoles(next);
  };

  async function call(work: Promise<ActionState>) {
    setBusy(true);
    setResult(null);
    const outcome = await work.catch(
      (): ActionState => ({ status: "error", message: t("common.error") }),
    );
    setBusy(false);
    setResult(outcome);
    if (outcome.status === "success") onSaved();
    router.refresh();
  }
  const save = () => {
    const input: DealTeamSettingsInput = {
      layoutIds: [...layoutIds],
      roles: roles.map(({ id, name, active, revenue, overlay }) => ({
        ...(id ? { id } : {}),
        ...{ name, active },
        // What is no number is refused by the server, which names the role.
        revenue: typeof revenue === "number" ? revenue : revenue === null ? 0 : -1,
        overlay: typeof overlay === "number" ? overlay : overlay === null ? 0 : -1,
      })),
      ...{ preferred, splits },
    };
    void call(saveTeamSelling(orgSlug, input, settings?.revision ?? 0));
  };
  const place = (path: string) => {
    const [, index] = /^roles\.(\d+)\./.exec(path) ?? [];
    if (index !== undefined)
      return (
        roles[Number(index)]?.name.trim() || t("dealTeams.roleName", { number: Number(index) + 1 })
      );
    const split = SPLIT_KINDS.find((kind) => kind === path);
    return split && t(`dealTeams.card.${split}`);
  };

  if (off)
    return (
      <section aria-label={t("dealTeams.title")} className={panel}>
        <h2 className="text-xl font-semibold text-text">{t("dealTeams.title")}</h2>
        <p className="text-md text-text-muted">{t("dealTeams.off")}</p>
        <Problems state={result} />
        <Button isDisabled={busy} onPress={() => void call(switchTeamSelling(orgSlug, true))}>
          {t("dealTeams.enable")}
        </Button>
      </section>
    );

  return (
    <div className="space-y-4">
      <section aria-label={t("dealTeams.setUp")} className={panel}>
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-64 flex-1">
            <h2 className="text-xl font-semibold text-text">{t("dealTeams.setUp")}</h2>
            <p className="mt-1 text-md text-text-muted">{t("dealTeams.intro")}</p>
          </div>
          {settings && (
            <Button variant="secondary" isDisabled={busy} onPress={() => setDisabling(true)}>
              {t("dealTeams.disable")}
            </Button>
          )}
        </div>
        <fieldset className="space-y-2">
          <legend className="text-md font-semibold text-text-strong">
            {t("dealTeams.layout")}
          </legend>
          <p className="text-sm text-text-muted">{t("dealTeams.layoutText")}</p>
          {layouts.map(({ id, name }) => (
            <label key={id} className="flex items-center gap-2 text-md">
              <input
                type="checkbox"
                checked={layoutIds.includes(id)}
                onChange={(event) =>
                  setLayoutIds(
                    event.target.checked
                      ? [...layoutIds, id]
                      : layoutIds.filter((other) => other !== id),
                  )
                }
              />
              {name}
            </label>
          ))}
        </fieldset>
      </section>

      <section aria-label={t("dealTeams.roles")} className={panel}>
        <h2 className="text-lg font-semibold text-text">{t("dealTeams.roles")}</h2>
        <p className="text-sm text-text-muted">{t("dealTeams.rolesText")}</p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-md">
            <thead>
              <tr>
                <th className="px-2 py-2">{t("dealTeams.role")}</th>
                {SPLIT_KINDS.filter((split) => splits[split]).map((split) => (
                  <th key={split} className="w-40 px-2 py-2">
                    {t(
                      split === "revenue" ? "dealTeams.defaultRevenue" : "dealTeams.defaultOverlay",
                    )}
                  </th>
                ))}
                <th className="px-2 py-2">{t("dealTeams.active")}</th>
                <th className="px-2 py-2">{t("dealTeams.card.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {roles.map((role, index) => {
                const name = role.name.trim() || t("dealTeams.unnamed");
                return (
                  <tr key={role.key} className="border-t border-border align-top">
                    <td className="min-w-48 px-2 py-2">
                      <input
                        type="text"
                        aria-label={t("dealTeams.roleName", { number: index + 1 })}
                        className={controlClass}
                        maxLength={DEAL_TEAM_LIMITS.name}
                        value={role.name}
                        onChange={(event) => setRole(role.key, { name: event.target.value })}
                      />
                    </td>
                    {SPLIT_KINDS.filter((split) => splits[split]).map((split) => {
                      const label = t("dealTeams.defaultFor", {
                        ...{ split: t(`dealTeams.card.${split}`), name },
                      });
                      return (
                        <td key={split} className="px-2 py-2">
                          <DecimalInput
                            label={label}
                            aria-label={label}
                            className={controlClass}
                            value={role[split]}
                            minValue={0}
                            maximumFractionDigits={2}
                            onChange={(value) => setRole(role.key, { [split]: value })}
                          />
                        </td>
                      );
                    })}
                    <td className="px-2 py-4">
                      <input
                        type="checkbox"
                        aria-label={t("dealTeams.roleActive", { name })}
                        checked={role.active}
                        onChange={(event) => setRole(role.key, { active: event.target.checked })}
                      />
                    </td>
                    <td className="whitespace-nowrap px-2 py-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        isDisabled={index === 0}
                        aria-label={t("dealTeams.moveUp", { name })}
                        onPress={() => move(index, -1)}
                      >
                        <Icons.chevronUp aria-hidden className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        isDisabled={index === roles.length - 1}
                        aria-label={t("dealTeams.moveDown", { name })}
                        onPress={() => move(index, 1)}
                      >
                        <Icons.chevronDown aria-hidden className="h-4 w-4" />
                      </Button>
                      {!role.id && (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={t("dealTeams.removeRole", { name })}
                          onPress={() => setRoles(roles.filter(({ key }) => key !== role.key))}
                        >
                          {t("dealTeams.card.remove")}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Button
          variant="secondary"
          size="sm"
          isDisabled={roles.length >= DEAL_TEAM_LIMITS.roles}
          onPress={() =>
            setRoles([
              ...roles,
              {
                ...{ key: crypto.randomUUID(), name: "", active: true },
                ...{ revenue: 0, overlay: 0 },
              },
            ])
          }
        >
          {t("dealTeams.addRole")}
        </Button>
        {settings && <p className="text-sm text-text-muted">{t("dealTeams.keepRoles")}</p>}
      </section>

      <section aria-label={t("dealTeams.splits")} className={panel}>
        <h2 className="text-lg font-semibold text-text">{t("dealTeams.splits")}</h2>
        <p className="text-sm text-text-muted">{t("dealTeams.splitsText")}</p>
        {SPLIT_KINDS.map((split) => (
          <label key={split} className="flex items-start gap-2 text-md">
            <input
              type="checkbox"
              className="mt-1"
              checked={splits[split]}
              onChange={(event) => setSplits({ ...splits, [split]: event.target.checked })}
            />
            <span>
              <span className="font-semibold">
                {t(split === "revenue" ? "dealTeams.useRevenue" : "dealTeams.useOverlay")}
              </span>
              <span className="block text-sm text-text-muted">
                {t(split === "revenue" ? "dealTeams.useRevenueText" : "dealTeams.useOverlayText")}
              </span>
            </span>
          </label>
        ))}
        {settings && SPLIT_KINDS.some((split) => splits[split] && !settings.splits[split]) && (
          <p className="text-sm text-text">{t("dealTeams.existing")}</p>
        )}
      </section>

      <section aria-label={t("dealTeams.preferred")} className={panel}>
        <h2 className="text-lg font-semibold text-text">{t("dealTeams.preferred")}</h2>
        <label className="flex items-start gap-2 text-md">
          <input
            type="checkbox"
            className="mt-1"
            checked={preferred}
            onChange={(event) => setPreferred(event.target.checked)}
          />
          <span>
            <span className="font-semibold">{t("dealTeams.usePreferred")}</span>
            <span className="block text-sm text-text-muted">{t("dealTeams.usePreferredText")}</span>
          </span>
        </label>
      </section>

      <Problems state={result} place={place} />
      <div className="flex items-center gap-2">
        <Button isDisabled={busy} onPress={save}>
          {t(busy ? "dealTeams.saving" : "dealTeams.save")}
        </Button>
        {isSaved && !busy && result === null && (
          <p role="status" className="text-sm text-text-muted">
            {t("dealTeams.saved")}
          </p>
        )}
        {onCancel && (
          <Button variant="secondary" isDisabled={busy} onPress={onCancel}>
            {t("dealTeams.cancel")}
          </Button>
        )}
      </div>
      <ConfirmDialog
        isOpen={disabling}
        onOpenChange={setDisabling}
        title={t("dealTeams.disableTitle")}
        message={t("dealTeams.disableText")}
        confirmLabel={t("dealTeams.disable")}
        cancelLabel={t("dealTeams.cancel")}
        onConfirm={() => {
          setDisabling(false);
          void call(switchTeamSelling(orgSlug, false));
        }}
      />
    </div>
  );
}
