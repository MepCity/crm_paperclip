import type { ComponentProps } from "react";
import { Icons } from "@/components/ui/icon";

export function SettingsListSearch({
  label,
  placeholder = label,
  className = "w-(--size-settings-search-width)",
  ...input
}: Omit<ComponentProps<"input">, "type"> & { label: string }) {
  return (
    <div className={`relative max-w-full ${className}`}>
      <Icons.filterSearch
        aria-hidden
        className="pointer-events-none absolute inset-s-(--size-list-filter-search-icon-inset) top-1/2 size-(--size-list-filter-search-icon) -translate-y-1/2 text-text"
      />
      <input
        {...input}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        className="crm-field-focus h-(--size-list-filter-search-height) w-full rounded-md border border-control-border bg-surface pe-3 ps-(--size-list-filter-search-padding) text-sm font-normal text-text outline-none placeholder:text-text-placeholder"
      />
    </div>
  );
}
