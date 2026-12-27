"use client";

import type { DashboardComponent } from "@crm/core/dashboards/types";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { homeCurrencyCode } from "@/lib/records/record-format";
import { ComponentView } from "./component-view";
import { componentTitle } from "./labels";
import { GALLERY, type ReadyDashboardId } from "./ready-made";
import { sampleResult } from "./sample";

const ROW = 88;

/** Ready components with sample numbers; choosing a card adds it. */
export function GalleryDialog({
  section,
  modules,
  onSection,
  onChoose,
  onClose,
}: {
  section: ReadyDashboardId;
  modules: readonly string[];
  onSection(section: ReadyDashboardId): void;
  onChoose(component: DashboardComponent): void;
  onClose(): void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const currency = homeCurrencyCode(useFormat());
  const names = {
    person: (count: number) => t("dashboards.gallery.person", { count }),
    item: (count: number) => t("dashboards.gallery.item", { count }),
  };
  const offered = (GALLERY.find(({ id }) => id === section)?.components ?? []).filter(
    ({ module, rows }) =>
      [module, ...rows.map((row) => row.module)].every((name) => modules.includes(name)),
  );
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => !open && onClose()}
      panelStyle={{ width: "min(1240px, 96vw)", maxHeight: "95dvh", overflow: "auto" }}
    >
      <div className="space-y-5 p-6">
        <header className="flex items-center justify-between">
          <h2 id={titleId} className="text-xl font-semibold">
            {t("dashboards.gallery.title")}
          </h2>
          <Button variant="icon" aria-label={t("common.actions.close")} onPress={onClose}>
            <Icons.close className="size-5" aria-hidden />
          </Button>
        </header>
        <div className="grid gap-5 md:grid-cols-[13rem_1fr]">
          <nav aria-label={t("dashboards.gallery.kinds")} className="flex flex-col gap-1">
            {GALLERY.map(({ id }) => (
              <Button
                key={id}
                variant={id === section ? "primary" : "ghost"}
                className="w-full justify-start"
                aria-pressed={id === section}
                onPress={() => onSection(id)}
              >
                {t(`dashboards.readyNames.${id}` as MessageKey)}
              </Button>
            ))}
          </nav>
          <div className="min-w-0">
            <p className="pb-2 text-sm text-text-muted">{t("dashboards.gallery.sample")}</p>
            <ul className="grid grid-cols-12 content-start gap-3 [grid-auto-flow:dense]">
              {offered.map((component) => {
                const title = componentTitle(component.title, t);
                return (
                  <li
                    key={component.id}
                    className="group relative col-span-12 flex flex-col overflow-hidden rounded-xl border border-border bg-surface p-3 lg:[grid-column:span_var(--columns)]"
                    style={
                      {
                        "--columns": component.width,
                        gridRow: `span ${component.height}`,
                        height: component.height * ROW + (component.height - 1) * 12,
                      } as React.CSSProperties
                    }
                  >
                    <h3
                      className="truncate pb-2 text-[length:var(--size-card-title-font)] font-semibold text-text"
                      title={title}
                    >
                      {title}
                    </h3>
                    {/* The sample is a picture: what counts is the button over it. */}
                    <div
                      aria-hidden
                      inert
                      className="flex min-h-0 flex-1 flex-col group-hover:opacity-30"
                    >
                      <ComponentView
                        component={component}
                        result={sampleResult(component, names, currency)}
                      />
                    </div>
                    <button
                      type="button"
                      aria-label={t("dashboards.gallery.add", { name: title })}
                      onClick={() => onChoose(component)}
                      className="absolute inset-0 flex cursor-pointer items-center justify-center rounded-xl opacity-0 outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus-ring group-hover:opacity-100"
                    >
                      <span className="rounded-full bg-primary p-2 text-primary-text">
                        <Icons.plus className="size-5" aria-hidden />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>
    </TopAlignedModal>
  );
}
