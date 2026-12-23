"use client";

import type { UiLanguage } from "@/i18n/resolve-language";

const LANGUAGES: readonly { id: UiLanguage; name: string }[] = [
  { id: "tr", name: "Türkçe" },
  { id: "en", name: "English" },
];

/** A plain form of submit buttons: the choice also works before the page's scripts have loaded. */
export function LanguageButtons({
  label,
  selected,
  action,
  className,
}: {
  label: string;
  selected: UiLanguage;
  action: (formData: FormData) => Promise<void> | void;
  className?: string;
}) {
  return (
    <form action={action} aria-label={label} className={className}>
      {LANGUAGES.map(({ id, name }) => (
        <button
          key={id}
          type="submit"
          name="language"
          value={id}
          lang={id}
          aria-pressed={selected === id}
        >
          {name}
        </button>
      ))}
    </form>
  );
}
