import type { FormatOptions } from "@crm/core/format";
import type { ActivityKind, ListResult } from "@crm/core/records";
import type { ComponentType, SVGProps } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import "@/components/parts.css";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePageRenderTime } from "@/lib/api/client/page-hydration";
import { type ActivityDue, activityDue, formatActivityRibbonDate } from "./activity-due";

export interface ActivityRibbonProps {
  kind: ActivityKind;
  dateText: string | null;
  /** Colours the flag; the tooltip says the same in words. */
  due?: ActivityDue | null;
  href?: string;
  className?: string;
}

const KIND_ICONS: Record<ActivityKind, ComponentType<SVGProps<SVGSVGElement>>> = {
  task: Icons.task,
  meeting: Icons.calendar,
  call: Icons.phone,
  appointment: Icons.clock,
};

function formatAccessibleLabel(
  kind: ActivityKind,
  dateText: string | null | undefined,
  t: ReturnType<typeof useUiTranslations>,
): string {
  const trimmed = dateText?.trim();
  const name = t(`recordUi.list.activityKinds.${kind}` as MessageKey);
  if (trimmed) {
    return kind === "task"
      ? t("recordUi.list.openActivityDue", { kind: name, date: trimmed })
      : t("recordUi.list.openActivityAt", { kind: name, date: trimmed });
  }
  return t("recordUi.list.openActivity", { kind: name });
}

/**
 * Activity date ribbon displayed on list row (L-41 / AX-44).
 * Rendered between row checkbox and record link when an open activity exists.
 */
export function ActivityRibbon({ kind, dateText, due, href, className }: ActivityRibbonProps) {
  const Icon = KIND_ICONS[kind] ?? Icons.check;
  const hasDateText = Boolean(dateText && dateText.trim().length > 0);
  const t = useUiTranslations();
  const label = formatAccessibleLabel(kind, dateText, t);
  const accessibleLabel = due
    ? t("recordTools.lists.activityDue", { activity: label, state: t(`recordTools.lists.${due}`) })
    : label;

  const classes = [
    "activity-ribbon",
    `activity-ribbon--${kind}`,
    hasDateText ? "" : "activity-ribbon--icon-only",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const content = (
    <>
      <Icon aria-hidden="true" className="activity-ribbon-icon" data-part="icon" data-kind={kind} />
      {hasDateText ? (
        <span className="activity-ribbon-date" data-part="date">
          {dateText}
        </span>
      ) : null}
    </>
  );

  if (href) {
    return (
      <a
        href={href}
        aria-label={accessibleLabel}
        title={accessibleLabel}
        className={classes}
        data-due={due ?? undefined}
        data-part="activity-ribbon"
        data-kind={kind}
      >
        {content}
      </a>
    );
  }

  return (
    <span
      role="img"
      aria-label={accessibleLabel}
      title={accessibleLabel}
      className={classes}
      data-due={due ?? undefined}
      data-part="activity-ribbon"
      data-kind={kind}
    >
      {content}
    </span>
  );
}

export type ListActivitySummary = NonNullable<ListResult["activitySummaries"]>[string];

/** Activity flag and the list's hover action in the same column. */
export function ListActivityBadge({
  summary,
  format,
  href,
  quickAction,
}: {
  summary?: ListActivitySummary;
  format: FormatOptions;
  href?: (activity: ListActivitySummary) => string;
  quickAction?: boolean;
}) {
  const renderedAt = usePageRenderTime();
  const t = useUiTranslations();
  return (
    <div className="relative flex items-start">
      {summary ? (
        <div className="py-(--size-list-row-pad) pe-2" data-part="activity-flag">
          <ActivityRibbon
            kind={summary.kind}
            due={activityDue(summary, format, new Date(renderedAt ?? Date.now()))}
            href={href?.(summary)}
            dateText={formatActivityRibbonDate(summary.date, format)}
          />
        </div>
      ) : null}
      {quickAction ? (
        <Button
          variant="ghost"
          size="compact"
          aria-label={t("recordUi.list.recordActivity")}
          data-part="activity-quick-action"
          laterModule="P3"
          className={
            summary
              ? "absolute top-(--size-list-checkbox-offset) right-0 opacity-0 transition-none group-hover/row:opacity-100 group-focus-within/row:opacity-100"
              : "mt-(--size-list-checkbox-offset) opacity-0 transition-none group-hover/row:opacity-100 group-focus-within/row:opacity-100"
          }
        >
          <Icons.activity aria-hidden className="h-4 w-4" />
        </Button>
      ) : null}
    </div>
  );
}

export default ActivityRibbon;
