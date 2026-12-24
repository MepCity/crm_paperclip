"use client";

import type { ActivityKind } from "@crm/core/records";
import type { ReactNode } from "react";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { english } from "@/i18n/catalogs";
import { useRecordLabel } from "@/i18n/record-labels";
import type { ParentActivityCategory, ParentActivityRow } from "@/lib/records/parent-activities";
import "./activity-categories-card-body.css";

export type { ParentActivityCategory, ParentActivityRow };

export interface ActivityCategoriesCardBodyProps {
  variant: "open" | "closed";
  categories: readonly ParentActivityCategory[];
  /** What the reader added to each activity. */
  addedFields?: (kind: ActivityKind, row: ParentActivityRow) => ReactNode;
}

const categoryDefinitions = [
  { kind: "task", label: english.metadata.modules.Tasks.plural, Icon: Icons.task },
  { kind: "meeting", label: english.metadata.modules.Meetings.plural, Icon: Icons.calendar },
  { kind: "call", label: english.metadata.modules.Calls.plural, Icon: Icons.phone },
  {
    kind: "appointment",
    label: english.metadata.modules.Appointments__s.plural,
    Icon: Icons.clock,
  },
] as const;

export function ActivityCategoriesCardBody({
  variant,
  categories,
  addedFields,
}: ActivityCategoriesCardBodyProps) {
  const recordLabel = useRecordLabel();
  const prefix = variant === "open" ? "Open" : "Closed";

  // Records nobody books appointments for keep the three columns they had.
  const shown = categoryDefinitions.filter(
    ({ kind }) =>
      kind !== "appointment" || categories.some((item) => item.kind === kind && item.count > 0),
  );

  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard focusable
    <div className="activity-categories-card-body" tabIndex={0}>
      {shown.map(({ kind, label, Icon }) => {
        const category = categories.find((item) => item.kind === kind);
        const count = category?.count ?? 0;
        const rows = category?.rows ?? [];
        const title = recordLabel(`${prefix} ${label}`);

        return (
          <section
            key={kind}
            aria-label={`${title} (${count})`}
            className="activity-categories-column"
          >
            <h3 aria-label={`${title} (${count})`} className="activity-categories-heading">
              <Icon size={18} aria-hidden="true" />
              <span>{title}</span>
              <span className="activity-categories-count">{count}</span>
            </h3>
            <ul className="activity-categories-rows">
              {rows.length === 0 ? (
                <li className="activity-categories-row text-text-empty">
                  {recordLabel("No records found")}
                </li>
              ) : (
                rows.map((row) => (
                  <li key={row.id} className="activity-categories-row">
                    <Link href={row.href} className="activity-categories-subject">
                      {row.subject}
                    </Link>
                    {row.dateText !== null && <div>{row.dateText}</div>}
                    {row.ownerName !== null && (
                      <div className="activity-categories-owner">
                        <Icons.userRound size={16} aria-hidden="true" />
                        <span>{row.ownerName}</span>
                      </div>
                    )}
                    {row.contactName ? (
                      <div className="activity-categories-owner" data-part="contact">
                        <Icons.phone size={16} aria-hidden="true" />
                        <span>{row.contactName}</span>
                      </div>
                    ) : null}
                    {row.details.length > 0 && (
                      <dl className="activity-categories-details">
                        {row.details.map((detail) => (
                          <div key={detail.label}>
                            <dt>{detail.label}</dt>
                            <dd>: {detail.value}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    {addedFields?.(kind, row)}
                  </li>
                ))
              )}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
