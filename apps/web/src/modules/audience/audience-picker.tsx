"use client";

import {
  AUDIENCE_KINDS,
  type AudienceChoices,
  type AudienceSubject,
} from "@crm/core/audience/model";
import { MultiSelect } from "@/components/ui/multi-select";
import { useUiTranslations } from "@/i18n/client-provider";

/** People, groups, roles and profiles, each in a list of its own. */
export function AudiencePicker({
  choices,
  value,
  onChange,
}: {
  choices: AudienceChoices;
  value: readonly AudienceSubject[];
  onChange(value: AudienceSubject[]): void;
}) {
  const t = useUiTranslations();
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {AUDIENCE_KINDS.map((kind) => (
        <MultiSelect
          key={kind}
          id={`audience-${kind}`}
          showLabel
          label={t(`audience.${kind}`)}
          placeholder={t("audience.none")}
          options={choices[kind].map(({ id, name }) => ({ id, label: name }))}
          value={value.filter((subject) => subject.kind === kind).map(({ id }) => id)}
          onChange={(ids) =>
            onChange([
              ...value.filter((subject) => subject.kind !== kind),
              ...ids.map((id) => ({ kind, id })),
            ])
          }
        />
      ))}
    </div>
  );
}

/** "1 role, 2 groups"; the names are in the title. */
export function AudienceSummary({
  choices,
  value,
}: {
  choices: AudienceChoices;
  value: readonly AudienceSubject[];
}) {
  const t = useUiTranslations();
  const parts = AUDIENCE_KINDS.flatMap((kind) => {
    const ids = value.filter((subject) => subject.kind === kind).map(({ id }) => id);
    const names = choices[kind].filter(({ id }) => ids.includes(id)).map(({ name }) => name);
    return names.length
      ? [{ names, text: t(`audience.${kind}Count`, { count: names.length }) }]
      : [];
  });
  return (
    <span title={parts.flatMap(({ names }) => names).join(", ")}>
      {parts.map(({ text }) => text).join(", ") || t("audience.nobody")}
    </span>
  );
}
