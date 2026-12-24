"use client";

import {
  SPLIT_KINDS,
  SPLIT_LIMITS,
  type SplitKind,
  type SplitShare,
  TEAM_ACCESS,
  type TeamAccess,
  type TeamRole,
} from "@crm/core/records/deal-team";
import { DecimalInput, type DecimalValue } from "@/components/ui/decimal-field";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";

export interface Person {
  id: string;
  name: string;
}
export interface ShareDraft {
  by: SplitShare["by"];
  value: DecimalValue;
}
/** `null`: the person is not in this split. */
export interface MemberDraft {
  user: string;
  role: string;
  access: TeamAccess;
  revenue: ShareDraft | null;
  overlay: ShareDraft | null;
}
export const emptyMember: MemberDraft = {
  ...{ user: "", role: "", access: "read", revenue: null, overlay: null },
};

export const controlClass =
  "w-full rounded-md border border-control-border bg-surface px-3 py-2 text-md text-text disabled:opacity-60";
const labelClass = "block text-sm font-semibold text-text-strong";

/** One person of a team as it is entered: who, in which role, with which access and shares. */
export function MemberFields({
  number,
  draft,
  onChange,
  people,
  roles,
  splits,
  isDisabled = false,
}: {
  number: number;
  draft: MemberDraft;
  onChange: (next: MemberDraft) => void;
  /** Who can be chosen; without it the person is fixed. */
  people?: readonly Person[];
  roles: readonly TeamRole[];
  /** Splits that are on, or none where no shares are asked for. */
  splits: Readonly<Record<SplitKind, boolean>>;
  isDisabled?: boolean;
}) {
  const t = useUiTranslations();
  const set = (next: Partial<MemberDraft>) => onChange({ ...draft, ...next });
  /** Another role brings its own percentages, as long as percentages are entered. */
  const chooseRole = (id: string) => {
    const role = roles.find((item) => item.id === id);
    const next = { ...draft, role: id };
    for (const split of SPLIT_KINDS)
      if (role && draft[split]?.by === "percent")
        next[split] = { by: "percent", value: role[split] };
    onChange(next);
  };
  const role = roles.find((item) => item.id === draft.role);
  return (
    <div className="space-y-3">
      {people && (
        <SearchableSelect
          label={t("dealTeams.card.userOf", { number })}
          valueText={
            people.find(({ id }) => id === draft.user)?.name ?? t("dealTeams.card.chooseUser")
          }
          options={people}
          optionKey={({ id }) => id}
          optionText={({ name }) => name}
          selectedKey={draft.user || null}
          onSelect={({ id }) => set({ user: id })}
          searchLabel={t("dealTeams.card.searchUser")}
          panelTitle={t("dealTeams.card.chooseUser")}
        >
          {({ id, name }) => <SelectItem id={id}>{name}</SelectItem>}
        </SearchableSelect>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label className={labelClass}>
          {t("dealTeams.card.role")}
          <select
            aria-label={t("dealTeams.card.roleOf", { number })}
            className={`${controlClass} mt-1 font-normal`}
            value={draft.role}
            disabled={isDisabled}
            onChange={(event) => chooseRole(event.target.value)}
          >
            <option value="">{t("dealTeams.card.chooseRole")}</option>
            {roles
              // The role somebody has stays theirs after it is switched off.
              .filter(({ id, active }) => active || id === draft.role)
              .map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        <label className={labelClass}>
          {t("dealTeams.card.access")}
          <select
            aria-label={t("dealTeams.card.accessOf", { number })}
            className={`${controlClass} mt-1 font-normal`}
            value={draft.access}
            disabled={isDisabled}
            onChange={(event) => set({ access: event.target.value as TeamAccess })}
          >
            {TEAM_ACCESS.map((access) => (
              <option key={access} value={access}>
                {t(`dealTeams.card.accessOptions.${access}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {SPLIT_KINDS.filter((split) => splits[split]).map((split) => {
        const share = draft[split];
        const name = t(`dealTeams.card.${split}`);
        return (
          <div key={split} className="space-y-2">
            {SPLIT_KINDS.every((kind) => splits[kind]) ? (
              <label className="flex items-center gap-2 text-md">
                <input
                  type="checkbox"
                  checked={share !== null}
                  disabled={isDisabled}
                  onChange={(event) =>
                    set({
                      [split]: event.target.checked
                        ? { by: "percent", value: role?.[split] ?? 0 }
                        : null,
                    })
                  }
                />
                {name}
              </label>
            ) : (
              <span className={labelClass}>{name}</span>
            )}
            {share && (
              <div className="flex items-start gap-2">
                <select
                  aria-label={t("dealTeams.card.byOf", { split: name, number })}
                  className={controlClass}
                  value={share.by}
                  disabled={isDisabled}
                  onChange={(event) =>
                    set({ [split]: { by: event.target.value as SplitShare["by"], value: null } })
                  }
                >
                  {(["percent", "amount"] as const).map((by) => (
                    <option key={by} value={by}>
                      {t(`dealTeams.card.byOptions.${by}`)}
                    </option>
                  ))}
                </select>
                <div className="w-full">
                  <DecimalInput
                    // A percentage and an amount are different entries.
                    key={share.by}
                    label={t("dealTeams.card.valueOf", { split: name, number })}
                    aria-label={t("dealTeams.card.valueOf", { split: name, number })}
                    className={controlClass}
                    value={share.value}
                    disabled={isDisabled}
                    minValue={0}
                    {...(share.by === "percent"
                      ? { maxValue: SPLIT_LIMITS[split], maximumFractionDigits: 2 }
                      : { maximumFractionDigits: 6 })}
                    onChange={(value) => set({ [split]: { ...share, value } })}
                  />
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
