"use client";

import type { OfferedWidget } from "@crm/core/client-code/model";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { ApiProvider } from "@/lib/api/client/provider";
import { DialogFrame } from "@/modules/functions/shared";
import type { RelatedListDefinition } from "@/modules/types";
import { fetchOfferedWidgets } from "./api";
import { WidgetFrame } from "./widget-frame";

const NONE: readonly OfferedWidget[] = [];
/** After the lists of a module and those of its lookup fields. */
const FIRST_ORDER = 200;

function useOffered(orgSlug: string, module?: string): readonly OfferedWidget[] {
  return (
    useQuery({
      queryKey: ["widgets", orgSlug, module ?? null],
      queryFn: () => fetchOfferedWidgets(orgSlug, module),
      retry: false,
      staleTime: 60_000,
    }).data ?? NONE
  );
}

/** Buttons of a record page that open a widget in a window; nothing while there are none. */
export function RecordWidgetButtons({
  orgSlug,
  module,
  recordId,
}: {
  orgSlug: string;
  module: string;
  recordId: string;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const offered = useOffered(orgSlug, module).filter(({ type }) => type === "button");
  const [opened, setOpened] = useState<OfferedWidget | null>(null);
  if (!offered.length) return null;
  return (
    <section aria-label={t("clientCode.widgets.title")} className="mb-3 flex flex-wrap gap-2">
      {offered.map((widget) => (
        <span key={widget.id} title={widget.description || undefined}>
          <Button variant="secondary" size="sm" onPress={() => setOpened(widget)}>
            {widget.name}
          </Button>
        </span>
      ))}
      {opened && (
        <DialogFrame title={opened.name} onClose={() => setOpened(null)}>
          <WidgetFrame
            orgSlug={orgSlug}
            widgetId={opened.id}
            language={language}
            place={{ kind: "button", module, recordId }}
            onClose={() => setOpened(null)}
          />
          <div className="flex justify-end">
            <Button variant="secondary" onPress={() => setOpened(null)}>
              {t("clientCode.dismiss")}
            </Button>
          </div>
        </DialogFrame>
      )}
    </section>
  );
}

/** One card among the related lists for every widget made for that place. */
export function useWidgetLists(orgSlug: string, module: string): readonly RelatedListDefinition[] {
  const language = useUiLanguage();
  const offered = useOffered(orgSlug, module);
  return useMemo(
    () =>
      offered
        .filter(({ type }) => type === "related_list")
        .map(
          ({ id, name }, index): RelatedListDefinition => ({
            id: `widget-${id}`,
            title: name,
            moduleKey: "P3",
            order: FIRST_ORDER + index,
            targetId: `related-list-widget-${id}`,
            emptyStateText: "",
            renderBody: ({ record }) =>
              record ? (
                <WidgetFrame
                  key={record.id}
                  orgSlug={orgSlug}
                  widgetId={id}
                  language={language}
                  place={{ kind: "related_list", module, recordId: record.id }}
                />
              ) : null,
          }),
        ),
    [offered, orgSlug, module, language],
  );
}

function HomeCards({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const offered = useOffered(orgSlug);
  if (!offered.length) return null;
  return (
    <section
      aria-label={t("clientCode.widgets.title")}
      className="mx-auto grid max-w-6xl gap-4 px-8 pb-10 lg:grid-cols-2"
    >
      {offered.map(({ id, name, description }) => (
        <article key={id} className="space-y-3 rounded-md border border-border bg-surface p-5">
          <h2 className="font-semibold text-text">{name}</h2>
          {description && <p className="text-sm text-text-muted">{description}</p>}
          <WidgetFrame
            orgSlug={orgSlug}
            widgetId={id}
            language={language}
            place={{ kind: "home" }}
          />
        </article>
      ))}
    </section>
  );
}

/** The widgets of the home page. */
export const HomeWidgets = ({ orgSlug }: { orgSlug: string }) => (
  <ApiProvider key={orgSlug} orgSlug={orgSlug}>
    <HomeCards orgSlug={orgSlug} />
  </ApiProvider>
);

/** A widget as the whole page of a web tab. */
export function WebTabWidget({
  orgSlug,
  widgetId,
  name,
}: {
  orgSlug: string;
  widgetId: string;
  name: string;
}) {
  const language = useUiLanguage();
  return (
    <ApiProvider key={orgSlug} orgSlug={orgSlug}>
      <section aria-label={name} className="flex h-[calc(100dvh-7rem)] flex-col p-3">
        <WidgetFrame
          fill
          orgSlug={orgSlug}
          widgetId={widgetId}
          language={language}
          place={{ kind: "web_tab" }}
        />
      </section>
    </ApiProvider>
  );
}
