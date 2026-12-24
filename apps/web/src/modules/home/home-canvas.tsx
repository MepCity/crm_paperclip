"use client";

import type { HomeComponent } from "@crm/core/home-pages/model";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { apiFetch } from "@/lib/api/client/fetch";
import { type GridEditing, GridFrame } from "@/modules/analytics/grid-frame";
import { ReorderDialog } from "@/modules/analytics/reorder-dialog";
import { DEFAULT_WORKQUEUE_PERIOD, type NamedWorkqueuePeriod } from "@/modules/workqueue/periods";
import { HomeComponentBody } from "./home-component";
import { homeComponentTitle } from "./home-text";
import type { HomeResults } from "./port";

/** What decides the content; moving, resizing and renaming do not. */
const contentOf = ({ title: _t, width: _w, height: _h, ...content }: HomeComponent) =>
  JSON.stringify(content);

/** The components of a page in a short list, by the names their cards have. */
export function HomeReorder({
  orgSlug,
  components,
  ...dialog
}: {
  orgSlug: string;
  components: readonly HomeComponent[];
  busy: boolean;
  onSave(components: HomeComponent[]): void;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { data } = useHomeResults(orgSlug, components, DEFAULT_WORKQUEUE_PERIOD);
  return (
    <ReorderDialog
      {...dialog}
      items={components}
      titleOf={(component) => homeComponentTitle(component, data?.[component.id], t, display)}
    />
  );
}

function useHomeResults(
  orgSlug: string,
  components: readonly HomeComponent[],
  period: NamedWorkqueuePeriod,
) {
  const read = components.filter(({ kind }) => kind !== "text" && kind !== "links");
  const key = ["home", orgSlug, period, read.map(contentOf).sort()];
  const { data, isError } = useQuery({
    queryKey: key,
    queryFn: async () =>
      (
        (await apiFetch(orgSlug, "/crm/v2.2/home_components", {
          method: "POST",
          read: true,
          body: { components: read, period },
        })) as { results: HomeResults }
      ).results,
    enabled: read.length > 0,
    placeholderData: keepPreviousData,
  });
  return { key, data, isError };
}

/** The components of a home page with what they show to this person. */
export function HomeCanvas({
  orgSlug,
  components,
  editing = null,
}: {
  orgSlug: string;
  components: readonly HomeComponent[];
  editing?: GridEditing<HomeComponent> | null;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const client = useQueryClient();
  const [period, setPeriod] = useState<NamedWorkqueuePeriod>(DEFAULT_WORKQUEUE_PERIOD);
  const { key, data, isError } = useHomeResults(orgSlug, components, period);
  return (
    <GridFrame
      items={components}
      titleOf={(component) => homeComponentTitle(component, data?.[component.id], t, display)}
      deleteMessage={(name) => t("homePages.deleteComponentText", { name })}
      editing={editing && { ...editing, arrange: true }}
      tools={(component, title) =>
        component.kind === "text" || component.kind === "links" ? null : (
          <Button
            variant="icon"
            size="compact"
            aria-label={t("homePages.refresh", { name: title })}
            onPress={() => void client.invalidateQueries({ queryKey: key })}
          >
            <Icons.refresh className="size-3.5" aria-hidden />
          </Button>
        )
      }
    >
      {(component) => (
        <HomeComponentBody
          orgSlug={orgSlug}
          component={component}
          result={data?.[component.id]}
          failed={isError}
          title={homeComponentTitle(component, data?.[component.id], t, display)}
          period={period}
          onPeriod={setPeriod}
        />
      )}
    </GridFrame>
  );
}
