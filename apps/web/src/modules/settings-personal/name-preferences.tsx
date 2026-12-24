"use client";

import { NAME_ORDER_IDS, NAME_ORDERS, NAME_SORTS } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import type { PersonalSettings, PersonalSettingsActions } from "./port";

/** How the person wants names shown and sorted. Each choice is saved at once. */
export function NamePreferences({
  names,
  onSave,
}: {
  names: PersonalSettings["names"];
  onSave: PersonalSettingsActions["saveNames"];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [chosen, setChosen] = useState(names);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const part = {
    salutation: t("settings.personal.salutation"),
    first: t("settings.labels.firstName"),
    last: t("settings.labels.lastName"),
  };

  async function save(change: Partial<PersonalSettings["names"]>) {
    const before = chosen;
    const next = { ...chosen, ...change };
    setChosen(next);
    setPending(true);
    setFailed(false);
    const result = await onSave(next).catch(() => null);
    setPending(false);
    if (result?.status === "success") return router.refresh();
    setChosen(before);
    setFailed(true);
  }

  const controlClass = "rounded border border-control-border bg-surface px-3 py-2 text-md";
  return (
    <>
      <p className="mb-3 text-sm text-muted-foreground">{t("settings.personal.namesHelp")}</p>
      <div className="grid grid-cols-[200px_minmax(0,28rem)] items-center gap-x-6 gap-y-3 text-sm">
        <label htmlFor="name-format" className="text-right text-muted-foreground">
          {t("settings.labels.nameFormat")}
        </label>
        <select
          id="name-format"
          className={controlClass}
          disabled={pending}
          value={chosen.nameOrder ?? NAME_ORDER_IDS[0]}
          onChange={(event) => void save({ nameOrder: event.target.value })}
        >
          {NAME_ORDER_IDS.map((id) => (
            <option key={id} value={id}>
              {NAME_ORDERS[id].map((name) => part[name]).join(", ")}
            </option>
          ))}
        </select>
        <label htmlFor="sort-order" className="text-right text-muted-foreground">
          {t("settings.labels.sortOrder")}
        </label>
        <select
          id="sort-order"
          className={controlClass}
          disabled={pending}
          value={chosen.nameSort ?? NAME_SORTS[0]}
          onChange={(event) => void save({ nameSort: event.target.value })}
        >
          <option value="first-last">{`${part.first}, ${part.last}`}</option>
          <option value="last-first">{`${part.last}, ${part.first}`}</option>
        </select>
      </div>
      {failed && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {t("settings.personal.profileSaveError")}
        </p>
      )}
    </>
  );
}
