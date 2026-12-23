"use client";

import type { FieldDefinition } from "@crm/core/records";
import {
  TERRITORY_LIMITS,
  TERRITORY_PERMISSIONS,
  TERRITORY_RULE_MODULES,
  type Territory,
  type TerritoryInput,
  type TerritoryPermission,
  type TerritoryRuleModule,
  type TerritorySettings,
  territoryBranch,
  territoryTree,
} from "@crm/core/records/territories";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { MultiSelect } from "@/components/ui/multi-select";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { CriteriaRows, withRow } from "@/modules/automation-rules/condition-editor";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import {
  type ConditionDraft,
  conditionCriteria,
  conditionDraft,
} from "@/modules/automation-rules/draft";
import type { Named } from "@/modules/automation-rules/types";
import { Problems } from "@/modules/scoring-rules/problems";
import { type SaveResult, saveTerritory } from "./actions";

const NONE = "";
const panel = "space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs";
/** Every rule, whether the territory has one or not. */
const draftOf = (
  territory: Territory | undefined,
): Record<TerritoryRuleModule, ConditionDraft> => ({
  Accounts: conditionDraft(territory?.rules.Accounts ?? null),
  Leads: conditionDraft(territory?.rules.Leads ?? null),
  Deals: conditionDraft(territory?.rules.Deals ?? null),
});

export function TerritoryEditor({
  orgSlug,
  territory,
  parentId,
  territories,
  settings,
  fields,
  users,
}: {
  orgSlug: string;
  territory?: Territory;
  /** The parent of a new one. */
  parentId: string | null;
  territories: readonly Territory[];
  settings: TerritorySettings;
  fields: Readonly<Record<TerritoryRuleModule, readonly FieldDefinition[]>>;
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const list = `/crm/${orgSlug}/settings/territories`;
  const [draft, setDraft] = useState(() => ({
    name: territory?.name ?? "",
    description: territory?.description ?? "",
    parentId: territory ? territory.parentId : parentId,
    managerId: territory?.managerId ?? null,
    memberIds: territory?.memberIds ?? [],
    permission: territory?.permission ?? ("read" as TerritoryPermission),
  }));
  const [rules, setRules] = useState(() => draftOf(territory));
  const [result, setResult] = useState<SaveResult | null>(null);
  const [calling, setCalling] = useState(false);
  const [refreshing, refresh] = useTransition();
  const busy = calling || refreshing;
  const values = [draft, rules];
  const [changed, keep] = useChanged(values);
  const unsaved = useUnsavedChanges(changed);
  const set = (patch: Partial<typeof draft>) => setDraft((now) => ({ ...now, ...patch }));
  const own = territory ? territoryBranch(territories, territory.id) : new Set<string>();
  // People who left the organization stay visible until the territory is saved.
  const people = (chosen: readonly (string | null)[]) => [
    ...users,
    ...chosen.flatMap((id) =>
      id && !users.some((user) => user.id === id) ? [{ id, name: t("territories.former") }] : [],
    ),
  ];

  async function save() {
    setCalling(true);
    setResult(null);
    const outcome = await saveTerritory(
      orgSlug,
      {
        ...draft,
        rules: {
          Accounts: conditionCriteria(rules.Accounts),
          Leads: conditionCriteria(rules.Leads),
          Deals: conditionCriteria(rules.Deals),
        },
      } as TerritoryInput,
      territory && { id: territory.id, revision: territory.revision },
    ).catch((): SaveResult => ({ status: "error", message: t("common.error") }));
    setCalling(false);
    setResult(outcome);
    if (outcome.status !== "success") return;
    keep(values);
    if (territory) refresh(() => router.refresh());
    else {
      await unsaved.settle();
      router.push(list);
      router.refresh();
    }
  }
  const place = (path: string) => {
    const module = TERRITORY_RULE_MODULES.find((name) => path === `rules.${name}`);
    return module ? t(`territories.place.${module}`) : undefined;
  };

  return (
    <div className="space-y-4">
      {unsaved.dialog}
      <section aria-label={t(territory ? "territories.edit" : "territories.new")} className={panel}>
        <Link href={list}>{t("territories.back")}</Link>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="grow text-xl font-semibold text-text">
            {t(territory ? "territories.edit" : "territories.new")}
          </h2>
          <Button
            variant="secondary"
            isDisabled={busy}
            onPress={() => leaveOpenForms(() => router.push(list))}
          >
            {t("territories.cancel")}
          </Button>
          <Button isDisabled={busy} onPress={() => void save()}>
            {t(busy ? "territories.saving" : "territories.save")}
          </Button>
        </div>
        <Problems state={result} place={place} />
        {result?.status === "success" && (
          <p role="status" className="text-sm">
            {t("territories.saved")}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Labeled label={t("territories.nameField")}>
            <input
              className={controlClass}
              value={draft.name}
              maxLength={TERRITORY_LIMITS.name}
              onChange={(event) => set({ name: event.target.value })}
            />
          </Labeled>
          <Choice
            label={t("territories.parent")}
            value={draft.parentId ?? NONE}
            options={[
              { id: NONE, label: t("territories.noParent") },
              ...territoryTree(territories)
                .filter(({ node }) => !own.has(node.id))
                .map(({ node, depth }) => ({
                  id: node.id,
                  label: `${"\u00a0\u00a0".repeat(depth)}${node.name}`,
                })),
            ]}
            onChange={(id) => set({ parentId: id || null })}
          />
          <div>
            <Choice
              label={t("territories.manager")}
              value={draft.managerId ?? NONE}
              options={[
                { id: NONE, label: t("territories.noManager") },
                ...people([draft.managerId]).map(({ id, name }) => ({ id, label: name })),
              ]}
              onChange={(id) => set({ managerId: id || null })}
            />
            <p className="mt-1 text-sm text-text-muted">{t("territories.managerHint")}</p>
          </div>
          <MultiSelect
            variant="users"
            showLabel
            label={t("territories.members")}
            placeholder={t("territories.choosePeople")}
            options={people(draft.memberIds).map(({ id, name }) => ({ id, label: name }))}
            value={draft.memberIds}
            onChange={(memberIds) => set({ memberIds })}
          />
          <Labeled label={t("territories.description")}>
            <input
              className={controlClass}
              value={draft.description}
              maxLength={TERRITORY_LIMITS.description}
              onChange={(event) => set({ description: event.target.value })}
            />
          </Labeled>
          <div>
            <Choice
              label={t("territories.permission")}
              value={draft.permission}
              options={TERRITORY_PERMISSIONS.map((id) => ({
                id,
                label: t(`territories.permissions.${id}`),
              }))}
              onChange={(permission) => set({ permission })}
            />
            <p className="mt-1 text-sm text-text-muted">{t("territories.permissionHint")}</p>
          </div>
        </div>
      </section>

      <section aria-label={t("territories.rules")} className={panel}>
        <h3 className="text-lg font-semibold">{t("territories.rules")}</h3>
        <p className="text-sm text-text-muted">{t("territories.contactsHint")}</p>
        {TERRITORY_RULE_MODULES.map((module) => {
          const rule = rules[module];
          const name = display.getModulePlural(module);
          const change = (next: ConditionDraft) => setRules((now) => ({ ...now, [module]: next }));
          const off =
            (module === "Leads" && !settings.leadRules) ||
            (module === "Deals" && !settings.dealRules);
          return (
            <fieldset key={module} className="space-y-3 border-t border-border pt-4">
              <legend className="sr-only">{t("territories.ruleFor", { module: name })}</legend>
              <label className="flex items-center gap-2 text-md">
                <input
                  type="checkbox"
                  checked={!rule.all}
                  onChange={(event) =>
                    change(
                      event.target.checked
                        ? rule.rows.length
                          ? { ...rule, all: false }
                          : withRow(rule)
                        : { ...rule, all: true },
                    )
                  }
                />
                {t("territories.useRule", { module: name })}
              </label>
              {off && (
                <p className="text-sm text-text-muted">
                  {t("territories.ruleOff", { module: name })}
                </p>
              )}
              {rule.all ? (
                module === "Accounts" && (
                  <p className="text-sm text-text-muted">{t("territories.noRule")}</p>
                )
              ) : (
                <CriteriaRows
                  choices={{ module, fields: fields[module], users }}
                  draft={rule}
                  onChange={change}
                />
              )}
            </fieldset>
          );
        })}
      </section>
    </div>
  );
}
