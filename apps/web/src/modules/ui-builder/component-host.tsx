"use client";

import { isAppError } from "@crm/core/errors";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { ApiProvider } from "@/lib/api/client/provider";
import { ComponentView } from "./component-view";
import { fetchRecordComponents, type Opening, openComponent } from "./run-api";

/** Opens what somebody asked for and shows it, or says why not. */
function Opened({
  orgSlug,
  opening: first,
  version,
  onClose,
}: {
  orgSlug: string;
  opening: Opening;
  /** Another one opens the component anew, such as a record that was changed. */
  version?: string;
  onClose?: () => void;
}) {
  const t = useUiTranslations();
  // One and the same as long as the component is open: another one would start it over.
  const [opening] = useState(first);
  const { data, error, refetch } = useQuery({
    queryKey: ["ui-component", orgSlug, opening, version],
    queryFn: () => openComponent(orgSlug, opening),
    retry: false,
    // What was typed into it must not vanish because the window came back into view.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });
  if (isAppError(error) && error.code === "not_found" && opening.from.kind === "web_tab")
    return <Alert variant="warning">{t("webTabs.componentUnavailable")}</Alert>;
  if (error)
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Alert variant="danger">
          {isAppError(error) ? error.message : t("uiBuilder.run.failed")}
        </Alert>
        <Button variant="secondary" size="sm" onPress={() => void refetch()}>
          {t("uiBuilder.run.again")}
        </Button>
      </div>
    );
  if (!data) return <Spinner label={t("uiBuilder.run.loading")} />;
  return <ComponentView orgSlug={orgSlug} from={opening.from} opened={data} onClose={onClose} />;
}

/** A component in a window over the page, opened by a button. */
export function ComponentDialog({
  orgSlug,
  title,
  opening,
  onClose,
}: {
  orgSlug: string;
  title: string;
  opening: Opening;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const id = useId();
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={id}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(860px, 95vw)" }}
    >
      <div className="space-y-4 p-6 text-left">
        <div className="flex items-start gap-4">
          <h2 id={id} className="grow text-xl font-semibold text-text">
            {title}
          </h2>
          <Button variant="secondary" size="sm" onPress={onClose}>
            {t("common.actions.close")}
          </Button>
        </div>
        <ApiProvider orgSlug={orgSlug}>
          <Opened orgSlug={orgSlug} opening={opening} onClose={onClose} />
        </ApiProvider>
      </div>
    </TopAlignedModal>
  );
}

/** A component as a page of the menu. */
export function ComponentTab({
  orgSlug,
  id,
  name,
  from = "place",
}: {
  orgSlug: string;
  id: string;
  name: string;
  from?: "place" | "web_tab";
}) {
  const [opening] = useState<Opening>({ from: { kind: from, id } });
  return (
    <ApiProvider key={orgSlug} orgSlug={orgSlug}>
      <section aria-label={name} className="space-y-4 p-6">
        <h1 className="text-2xl font-semibold text-text">{name}</h1>
        <Opened orgSlug={orgSlug} opening={opening} />
      </section>
    </ApiProvider>
  );
}

/** The components of a record, each in a card; nothing while there are none. */
export function RecordComponents({
  orgSlug,
  module,
  recordId,
  version,
}: {
  orgSlug: string;
  module: string;
  recordId: string;
  version?: string;
}) {
  const { data } = useQuery({
    queryKey: ["ui-components", orgSlug, module],
    queryFn: () => fetchRecordComponents(orgSlug, module),
    retry: false,
  });
  return (data ?? []).map(({ id, title }) => (
    <section
      key={id}
      aria-label={title}
      className="mt-4 rounded-lg border border-border bg-surface p-4"
    >
      <h2 className="mb-3 text-lg font-semibold text-text">{title}</h2>
      <Opened
        key={recordId}
        orgSlug={orgSlug}
        opening={{ from: { kind: "place", id }, recordId }}
        version={version}
      />
    </section>
  ));
}
