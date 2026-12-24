"use client";

import { Header, MenuItem, MenuSection } from "react-aria-components";
import { Icons } from "@/components/ui/icon";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { choicesOf, type LOOK_KEYS } from "@/lib/display/model";
import { useDisplay } from "./display-provider";

const row = "flex cursor-default items-center outline-none data-focused:bg-surface-hover";
const ring =
  "data-focus-visible:ring-2 data-focus-visible:ring-inset data-focus-visible:ring-focus-ring";

/** One choice of the profile panel. The menu stays open, so the page shows each value at once. */
export function LookSection({ setting }: { setting: (typeof LOOK_KEYS)[number] }) {
  const t = useUiTranslations();
  const { settings, change } = useDisplay();
  const values: readonly string[] = choicesOf(setting);
  const isColor = setting === "color";
  return (
    <MenuSection
      selectionMode="single"
      disallowEmptySelection
      shouldCloseOnSelect={false}
      selectedKeys={[settings[setting]]}
      onSelectionChange={(keys) => {
        const [value] = keys === "all" ? [] : [...keys];
        if (value) change({ [setting]: String(value) });
      }}
      className="mb-2 flex flex-wrap gap-1.5 px-(--size-menu-inset)"
    >
      <Header className="w-full pt-1 text-sm text-text-muted">
        {t(`display.look.${setting}`)}
      </Header>
      {values.map((value) => {
        const name = t(`display.look.${isColor ? "colors." : ""}${value}` as MessageKey);
        return isColor ? (
          <MenuItem
            key={value}
            id={value}
            aria-label={name}
            textValue={name}
            data-theme-swatch={value}
            className={`${row} ${ring} size-7 justify-center rounded-full`}
          >
            {({ isSelected }) =>
              isSelected ? <Icons.check aria-hidden className="size-4 text-white" /> : null
            }
          </MenuItem>
        ) : (
          <MenuItem
            key={value}
            id={value}
            textValue={name}
            className={`${row} ${ring} rounded-md border border-border px-3 py-1 text-sm text-text data-selected:border-primary data-selected:bg-primary data-selected:text-primary-text`}
          >
            {name}
          </MenuItem>
        );
      })}
    </MenuSection>
  );
}
