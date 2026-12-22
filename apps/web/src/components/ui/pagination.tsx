"use client";

import { useUiTranslations } from "@/i18n/client-provider";
import { buttonSizes, buttonStyles } from "./button-styles";
import { Link } from "./link";

export interface PaginationProps {
  page: number;
  pageCount: number;
  href: (page: number) => string;
}

const disabledControlClass = `inline-flex items-center justify-center font-semibold rounded-md opacity-50 cursor-not-allowed ${buttonStyles.secondary} ${buttonSizes.sm}`;

function PageControl({
  label,
  page,
  href,
  disabled,
}: {
  label: string;
  page: number;
  href: (page: number) => string;
  disabled: boolean;
}) {
  if (disabled) {
    return (
      <span aria-disabled="true" className={disabledControlClass}>
        {label}
      </span>
    );
  }

  return (
    <Link href={href(page)} variant="secondary" size="sm">
      {label}
    </Link>
  );
}

export function Pagination({ page, pageCount, href }: PaginationProps) {
  const t = useUiTranslations();
  if (pageCount <= 1) return null;

  return (
    <nav aria-label={t("work.ui.pagination")} className="flex items-center gap-3">
      <PageControl
        label={t("records.utilities.previous")}
        page={page - 1}
        href={href}
        disabled={page <= 1}
      />
      <span className="text-sm text-text">{t("work.ui.page", { page, count: pageCount })}</span>
      <PageControl
        label={t("records.utilities.next")}
        page={page + 1}
        href={href}
        disabled={page >= pageCount}
      />
    </nav>
  );
}
