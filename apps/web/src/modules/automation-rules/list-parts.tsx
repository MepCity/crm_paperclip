"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SelectItem } from "@/components/ui/select";
import { useUiTranslations } from "@/i18n/client-provider";

const ALL = "all";

/** A column heading that filters the list; `all` is its text while everything is shown. */
export function HeaderFilter<T extends string>({
  label,
  all,
  allOptionLabel = all,
  valuePrefix,
  value,
  options,
  onChange,
}: {
  label: string;
  all: string;
  allOptionLabel?: string;
  valuePrefix?: string | undefined;
  value: T | "";
  options: readonly { id: T; label: string }[];
  onChange: (value: T | "") => void;
}) {
  const t = useUiTranslations();
  return (
    <SearchableSelect<{ id: string; label: string }>
      label={label}
      hideLabel
      valueText={options.find(({ id }) => id === value)?.label ?? all}
      valuePrefix={valuePrefix}
      options={[{ id: ALL, label: allOptionLabel }, ...options]}
      filledCaret
      optionKey={({ id }) => id}
      optionText={(option) => option.label}
      selectedKey={value || ALL}
      onSelect={({ id }) => onChange(id === ALL ? "" : (id as T))}
      searchLabel={t("common.actions.search")}
      panelTitle={label}
      triggerClassName="flex items-center gap-1 rounded-sm font-semibold text-text-strong outline-none data-focus-visible:ring-2 data-focus-visible:ring-focus-ring"
      popoverClassName="min-w-60"
      listClassName="max-h-64 overflow-y-auto"
    >
      {(option) => <SelectItem id={option.id}>{option.label}</SelectItem>}
    </SearchableSelect>
  );
}

export interface RowAction {
  id: string;
  label: string;
  onAction: () => void;
  isDisabled?: boolean;
}

/** What can be done with one row, behind three dots. */
export function RowMenu({ name, actions }: { name: string; actions: readonly RowAction[] }) {
  const t = useUiTranslations();
  const label = t("automation.moreOf", { name });
  return (
    <MenuTrigger>
      <Button variant="ghost" size="compact" aria-label={label}>
        <Icons.ellipsis aria-hidden className="size-4" />
      </Button>
      <Menu
        aria-label={label}
        disabledKeys={actions.filter(({ isDisabled }) => isDisabled).map(({ id }) => id)}
        onAction={(key) => actions.find(({ id }) => id === key)?.onAction()}
      >
        {actions.map(({ id, label: text }) => (
          <MenuItem key={id} id={id}>
            {text}
          </MenuItem>
        ))}
      </Menu>
    </MenuTrigger>
  );
}

const pill = (current: boolean) =>
  `rounded-full border px-4 py-1 text-md ${
    current ? "border-primary font-semibold text-primary" : "border-border text-text-muted"
  }`;

/** The pages below a heading, as rounded buttons. */
export function Pills<T extends string>({
  label,
  current,
  pills,
  onChange,
}: {
  label: string;
  current: T;
  pills: readonly { id: T; label: string }[];
  onChange: (id: T) => void;
}) {
  return (
    <fieldset aria-label={label} className="flex flex-wrap gap-2">
      {pills.map(({ id, label: text }) => (
        <button
          key={id}
          type="button"
          aria-pressed={id === current}
          className={pill(id === current)}
          onClick={() => onChange(id)}
        >
          {text}
        </button>
      ))}
    </fieldset>
  );
}

/** Pages with an address of their own. A page without one is not available yet. */
export function PageLinks({
  label,
  current,
  look = "tabs",
  atCardEdge,
  pages,
}: {
  label: string;
  current: string;
  look?: "tabs" | "pills" | "segmented" | "bordered-pills";
  atCardEdge?: boolean;
  pages: readonly { id: string; label: string; href?: string }[];
}) {
  const t = useUiTranslations();
  const tabs = look === "tabs";
  const segmented = look === "segmented";
  const borderedPills = look === "bordered-pills";
  return (
    <nav
      aria-label={label}
      data-settings-tabs={atCardEdge || undefined}
      className={
        tabs
          ? "flex flex-wrap gap-6 border-b border-border text-md"
          : segmented || borderedPills
            ? "inline-flex max-w-full flex-wrap gap-1 rounded-full border border-border bg-surface p-1"
            : "flex flex-wrap gap-2"
      }
    >
      {pages.map(({ id, label: text, href }) => {
        const on = id === current;
        const className = tabs
          ? on
            ? "border-b-2 border-primary pb-2 font-semibold text-text"
            : "pb-2 text-text-muted"
          : segmented
            ? `rounded-full px-4 py-1 text-sm ${on ? "bg-primary-subtle font-semibold text-primary-hover" : "text-text-muted"}`
            : `${pill(on)} ${borderedPills ? (on ? "bg-primary-subtle" : "border-transparent!") : ""}`;
        return href ? (
          <Link key={id} href={href} aria-current={on ? "page" : undefined} className={className}>
            {text}
          </Link>
        ) : (
          <span
            key={id}
            aria-disabled="true"
            title={t("common.laterModuleReason")}
            className={`${className} opacity-60`}
          >
            {text}
          </span>
        );
      })}
    </nav>
  );
}

/** Heading, explanation and what stands to their right. */
export function PageHead({
  title,
  intro,
  hideTitle = false,
  children,
}: {
  title: string;
  /** Only for screen readers, where the tab above says the same. */
  hideTitle?: boolean;
  intro?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 max-w-4xl space-y-1">
        <h2 className={hideTitle ? "sr-only" : "text-xl font-semibold text-text"}>{title}</h2>
        {intro && (
          <p className="text-sm leading-(--leading-settings-body) text-(--color-settings-description)">
            {intro}
          </p>
        )}
      </div>
      {children && <div className="flex flex-wrap items-center gap-3">{children}</div>}
    </div>
  );
}
