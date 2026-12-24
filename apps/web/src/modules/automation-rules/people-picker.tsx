"use client";

import type { RuleRecipient } from "@crm/core/automation/model";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass } from "./controls";
import type { EditorChoices } from "./types";

const keyOf = (person: RuleRecipient) =>
  "id" in person ? `${person.kind}:${person.id}` : person.kind;

/** The people of a rule: users, roles, groups and, where it makes sense, people of the record. */
export function PeoplePicker<T extends RuleRecipient>({
  label,
  choices,
  value,
  dynamic,
  onChange,
}: {
  label: string;
  choices: Pick<EditorChoices, "users" | "roles" | "groups">;
  value: readonly T[];
  /** Also people of the record; "record_owner" offers only the owner. */
  dynamic?: boolean | "record_owner";
  onChange: (value: T[]) => void;
}) {
  const t = useUiTranslations();
  const options = [
    ...(dynamic
      ? [
          { person: { kind: "record_owner" }, name: t("automation.recordOwner") },
          ...(dynamic === "record_owner"
            ? []
            : [{ person: { kind: "trigger_user" }, name: t("automation.triggerUser") }]),
        ]
      : []),
    ...choices.users.map(({ id, name }) => ({ person: { kind: "user", id }, name })),
    ...choices.roles.map(({ id, name }) => ({
      person: { kind: "role", id },
      name: t("automation.role", { name: accessName(name, t) }),
    })),
    ...choices.groups.map(({ id, name }) => ({
      person: { kind: "group", id },
      name: t("automation.group", { name }),
    })),
  ] as { person: T; name: string }[];
  const chosen = new Set(value.map(keyOf));
  const nameOf = (person: T) =>
    options.find((option) => keyOf(option.person) === keyOf(person))?.name ??
    t("automation.unknown");
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm text-text-muted">{label}</legend>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {value.map((person) => (
            <li
              key={keyOf(person)}
              className="flex items-center gap-1 rounded-md border border-border bg-surface-hover pl-3 text-sm text-text"
            >
              {nameOf(person)}
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("automation.removeRecipient", { name: nameOf(person) })}
                onPress={() => onChange(value.filter((other) => keyOf(other) !== keyOf(person)))}
              >
                <Icons.close className="size-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <select
        aria-label={`${label}: ${t("automation.addRecipient")}`}
        className={controlClass}
        value=""
        onChange={(event) => {
          const option = options.find(({ person }) => keyOf(person) === event.target.value);
          if (option) onChange([...value, option.person]);
        }}
      >
        <option value="">{t("automation.addRecipient")}</option>
        {options
          .filter(({ person }) => !chosen.has(keyOf(person)))
          .map(({ person, name }) => (
            <option key={keyOf(person)} value={keyOf(person)}>
              {name}
            </option>
          ))}
      </select>
    </fieldset>
  );
}
