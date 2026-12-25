"use client";

import type { ReactNode } from "react";
import { useRecordLabel } from "@/i18n/record-labels";
import type { TimelineSubtab } from "./types";
import "@/components/parts.css";
import { useUiTranslations } from "@/i18n/client-provider";

export interface TimelineSurfaceProps {
  subtabs: readonly TimelineSubtab[];
  activeSubtabId: string;
  onSubtabChange?: (id: string) => void;
  children: ReactNode;
}

export function TimelineSurface({
  subtabs,
  activeSubtabId,
  onSubtabChange,
  children,
}: TimelineSurfaceProps) {
  const t = useUiTranslations();
  const label = useRecordLabel();
  return (
    <section
      className="timeline-surface"
      data-timeline-surface
      aria-label={t("records.detail.timeline")}
    >
      <div
        className="timeline-subtab-list"
        role="tablist"
        aria-label={t("recordUi.timeline.sections")}
      >
        {subtabs.map((subtab) => {
          const active = subtab.id === activeSubtabId;
          return (
            <button
              key={subtab.id}
              type="button"
              role="tab"
              className="timeline-subtab"
              data-active={active ? "true" : "false"}
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onSubtabChange?.(subtab.id)}
            >
              {label(subtab.label)}
            </button>
          );
        })}
      </div>
      <div role="tabpanel">{children}</div>
    </section>
  );
}
