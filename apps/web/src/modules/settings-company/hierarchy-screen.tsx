"use client";

import type { HierarchyEffect, HierarchyPreference, HierarchySettings } from "@crm/core/access";
import { formatDateTime } from "@crm/core/format";
import { foldCase } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { RadioGroup } from "@/components/ui/radio-group";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { useSettingsLabel } from "@/i18n/settings-labels";
import type { ActionState } from "@/lib/action";
import { useFormat } from "@/lib/format-context";
import { CompanyTabs } from "./company-tabs";

export type ReportingPerson = {
  userId: string;
  name: string;
  role: string;
  reportsTo: string | null;
};
type SaveManager = (userId: string, reportsTo: string | null) => Promise<ActionState>;

/** Whether roles or managers decide whose records people see, and who reports to whom. */
export function HierarchyScreen({
  orgSlug,
  preference,
  people,
  administrator,
  onPreview,
  onSave,
  onManager,
}: {
  orgSlug: string;
  /** `updatedBy`: the name of the person; null when nobody has set it, or that person is gone. */
  preference: HierarchyPreference;
  people: readonly ReportingPerson[];
  /** Only administrators choose, and only they set managers while roles decide. */
  administrator: boolean;
  onPreview(input: HierarchySettings): Promise<ActionState & { effect?: HierarchyEffect }>;
  /** `agreed`: `version` of the effect that was shown. */
  onSave(input: HierarchySettings, agreed: number): Promise<ActionState>;
  onManager: SaveManager;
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
          description={t(`settings.hierarchy.${kind}Help`)}
          value={kind}
          isDisabled={!administrator}
          onChange={(value) => {
            setFailure(null);
            setKind(value === "reporting" ? "reporting" : "roles");
          }}
          options={(["roles", "reporting"] as const).map((value) => ({
            value,
            label: t(`settings.hierarchy.${value}`),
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
        {(administrator || preference.kind === "reporting") && (
          <ReportingLines
            people={people}
            decides={preference.kind === "reporting"}
            onManager={onManager}
          />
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

const PAGE = 100;

function ReportingLines({
  people,
  decides,
  onManager,
}: {
  people: readonly ReportingPerson[];
  /** Whether the lines count today. */
  decides: boolean;
  onManager: SaveManager;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const titleId = useId();
  const [query, setQuery] = useState("");
  const [onlyFree, setOnlyFree] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const names = new Map(people.map(({ userId, name }) => [userId, name]));
  const words = foldCase(query.trim());
  const found = people.filter(
    ({ name, reportsTo }) => (!onlyFree || !reportsTo) && foldCase(name).includes(words),
  );

  async function change(userId: string, manager: string) {
    setFailure(null);
    setPending(true);
    const result = await onManager(userId, manager || null).catch(() => null);
    setPending(false);
    if (result?.status === "success") {
      setEditing(null);
      router.refresh();
    } else
      setFailure(
        result?.status === "error"
          ? (result.fieldErrors?.reportsTo?.[0] ?? result.message)
          : t("settings.saveError"),
      );
  }

  return (
    <section aria-labelledby={titleId} className="flex w-full flex-col items-start gap-3">
      <h3 id={titleId} className="text-lg font-semibold">
        {t("settings.hierarchy.lines")}
      </h3>
      <p className="text-sm text-text-muted">
        {t(decides ? "settings.hierarchy.linesDecide" : "settings.hierarchy.linesPrepare")}
      </p>
      <div className="flex flex-wrap items-center gap-4">
        <input
          type="search"
          className={controlClass}
          aria-label={t("access.users.search")}
          placeholder={t("access.users.searchPlaceholder")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={onlyFree}
            onChange={(event) => setOnlyFree(event.target.checked)}
          />
          {t("settings.hierarchy.onlyUnmanaged")}
        </label>
      </div>
      {failure && <Alert variant="danger">{failure}</Alert>}
      <table className="w-full text-left text-md">
        <thead className="border-b border-border text-sm text-text-muted">
          <tr>
            <th className="py-2 font-normal">{t("settings.hierarchy.person")}</th>
            <th className="py-2 font-normal">{t("access.common.role")}</th>
            <th className="py-2 font-normal">{t("access.users.reportsTo")}</th>
          </tr>
        </thead>
        <tbody>
          {found.slice(0, limit).map(({ userId, name, role, reportsTo }) => (
            <tr key={userId} data-testid={`reporting-${userId}`} className="border-b border-border">
              <th scope="row" className="py-2 font-[inherit]">
                {name}
              </th>
              <td>{accessName(role, t)}</td>
              <td>
                {editing === userId ? (
                  <span className="flex items-center gap-2">
                    <select
                      className={controlClass}
                      aria-label={t("access.users.reportsToOf", { name })}
                      defaultValue={reportsTo ?? ""}
                      disabled={pending}
                      onChange={(event) => change(userId, event.target.value)}
                    >
                      <option value="">{t("access.users.nobody")}</option>
                      {people
                        .filter((other) => other.userId !== userId)
                        .map((other) => (
                          <option key={other.userId} value={other.userId}>
                            {`${other.name} (${accessName(other.role, t)})`}
                          </option>
                        ))}
                    </select>
                    <Button
                      variant="ghost"
                      size="sm"
                      onPress={() => {
                        setFailure(null);
                        setEditing(null);
                      }}
                    >
                      {t("common.actions.cancel")}
                    </Button>
                  </span>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("settings.hierarchy.changeManager", {
                      name,
                      manager: (reportsTo && names.get(reportsTo)) || t("access.users.nobody"),
                    })}
                    onPress={() => {
                      setFailure(null);
                      setEditing(userId);
                    }}
                  >
                    {(reportsTo && names.get(reportsTo)) || t("access.users.nobody")}
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!found.length && (
        <p className="text-sm text-text-muted">{t("settings.hierarchy.nobodyFound")}</p>
      )}
      {found.length > limit && (
        <Button variant="secondary" onPress={() => setLimit(limit + PAGE)}>
          {t("settings.hierarchy.showMore", { count: found.length - limit })}
        </Button>
      )}
    </section>
  );
}
