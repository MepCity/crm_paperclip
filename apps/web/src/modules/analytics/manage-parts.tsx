"use client";

import type { ReactNode } from "react";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePreference } from "@/lib/preferences";
import { CATEGORIES, type Category } from "./categories";
import { errorKey } from "./dashboard-editor";

export const headClass = "whitespace-nowrap px-3 py-2 text-left font-semibold";
export const cellClass = "max-w-72 truncate px-3 py-3";
/** What a cell without a value says. */
export const NONE = "-";

/** The layout a person chose last, for the pages that list dashboards. */
export function useLayout() {
  const [stored, setStored] = usePreference("dashboard-layout", "list");
  return [stored === "grid" ? "grid" : "list", setStored] as const;
}

export function ManageHeader({
  title,
  backHref,
  backLabel,
  layout,
  onLayout,
  children,
}: {
  title: string;
  backHref: string;
  backLabel: string;
  layout: "list" | "grid";
  onLayout(layout: "list" | "grid"): void;
  children?: ReactNode;
}) {
  const t = useUiTranslations();
  const Icon = layout === "list" ? Icons.list : Icons.grid;
  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-border bg-surface p-3">
      <Link href={backHref} aria-label={backLabel} variant="icon">
        <Icons.arrowLeft className="size-4" aria-hidden />
      </Link>
      <h1 className="mr-auto text-xl font-semibold">{title}</h1>
      {children}
      <span className="relative inline-flex items-center">
        <Icon className="pointer-events-none absolute left-2 size-4" aria-hidden />
        <select
          className={`${controlClass} pl-8`}
          aria-label={t("dashboards.manage.layout")}
          value={layout}
          onChange={(event) => onLayout(event.target.value === "grid" ? "grid" : "list")}
        >
          <option value="list">{t("dashboards.manage.list")}</option>
          <option value="grid">{t("dashboards.manage.grid")}</option>
        </select>
      </span>
    </header>
  );
}

export function CategorySelect({
  value,
  onChange,
  className = "",
}: {
  value: Category;
  onChange(category: Category): void;
  className?: string;
}) {
  const t = useUiTranslations();
  return (
    <span className={`relative inline-flex items-center ${className}`}>
      <select
        className="crm-field-focus h-(--size-analytics-control-height) w-full appearance-none rounded-(--radius-analytics-control) border border-control-border bg-surface pl-2.5 pr-6 text-sm text-text outline-none"
        aria-label={t("dashboards.category")}
        value={value}
        onChange={(event) => onChange(event.target.value as Category)}
      >
        {CATEGORIES.map((name) => (
          <option key={name} value={name}>
            {t(`dashboards.categories.${name}`)}
          </option>
        ))}
      </select>
      <Icons.recordFormCaret
        aria-hidden="true"
        className="pointer-events-none absolute right-2 h-(--size-form-caret-height) w-(--size-form-caret-width) text-(--color-form-caret)"
      />
    </span>
  );
}

export function FavoriteButton({
  name,
  favorite,
  isDisabled,
  onPress,
}: {
  name: string;
  favorite: boolean;
  isDisabled: boolean;
  onPress(): void;
}) {
  const t = useUiTranslations();
  return (
    <Button
      variant="icon"
      size="compact"
      isDisabled={isDisabled}
      aria-pressed={favorite}
      aria-label={t(favorite ? "dashboards.removeFavorite" : "dashboards.addFavorite", { name })}
      className={favorite ? "text-primary" : "text-text-muted"}
      onPress={onPress}
    >
      <span aria-hidden>{favorite ? "★" : "☆"}</span>
    </Button>
  );
}

type Outcome = { ok: true } | { ok: false; error: { code: string } };
/** One change at a time; what the page shows afterwards is read again from the server. */
export function useChange(reload: () => void) {
  const t = useUiTranslations();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    alert: error && (
      <p role="alert" className="p-3 text-danger">
        {error}
      </p>
    ),
    async change(work: () => Promise<Outcome>, texts: Readonly<Record<string, string>> = {}) {
      if (busy) return false;
      setBusy(true);
      setError(null);
      try {
        const outcome = await work();
        if (!outcome.ok) setError(texts[outcome.error.code] ?? t(errorKey(outcome.error.code)));
        reload();
        return outcome.ok;
      } catch {
        setError(t("dashboards.errors.unavailable"));
        return false;
      } finally {
        setBusy(false);
      }
    },
  };
}
