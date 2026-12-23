"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { ApiProvider } from "@/lib/api/client/provider";
import { fetchOfferedKiosks, type OfferedKiosk, startKiosk } from "./run-api";
import { useKiosk } from "./run-dialog";

function useOffered(orgSlug: string, module?: string): readonly OfferedKiosk[] {
  return (
    useQuery({
      queryKey: ["kiosks", orgSlug, module ?? null],
      queryFn: () => fetchOfferedKiosks(orgSlug, module),
      retry: false,
    }).data ?? []
  );
}

/** The kiosks that open on this record; nothing while there are none. */
export function RecordKiosks({
  orgSlug,
  module,
  recordId,
}: {
  orgSlug: string;
  module: string;
  recordId: string;
}) {
  const t = useUiTranslations();
  const queryClient = useQueryClient();
  const offered = useOffered(orgSlug, module);
  const { open, busy, dialog } = useKiosk({
    orgSlug,
    // Its actions can have changed anything on the page.
    onClosed: () => void queryClient.invalidateQueries(),
  });
  if (!offered.length) return dialog;
  return (
    <section aria-label={t("kiosks.offered")} className="mb-3 flex flex-wrap gap-2">
      {offered.map(({ id, title, description }) => (
        <span key={id} title={description || undefined}>
          <Button
            variant="secondary"
            size="sm"
            isDisabled={busy}
            onPress={() =>
              open(title, (fresh) =>
                startKiosk(orgSlug, {
                  from: { kind: "place", id },
                  record: { module, recordId },
                  fresh,
                }),
              )
            }
          >
            {title}
          </Button>
        </span>
      ))}
      {dialog}
    </section>
  );
}

function HomeCards({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const offered = useOffered(orgSlug);
  const { open, busy, dialog } = useKiosk({ orgSlug });
  if (!offered.length) return dialog;
  return (
    <section aria-labelledby="home-kiosks" className="mx-auto max-w-6xl px-8 pb-10">
      <h2 id="home-kiosks" className="mb-3 text-lg font-semibold text-text">
        {t("kiosks.offered")}
      </h2>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {offered.map(({ id, title, description }) => (
          <li key={id} className="flex flex-col rounded-md border border-border bg-surface p-5">
            <h3 className="font-semibold text-text">{title}</h3>
            {description && <p className="mt-1 text-sm text-text-muted">{description}</p>}
            <div className="mt-auto pt-4">
              <Button
                size="sm"
                isDisabled={busy}
                aria-label={t("kiosks.openNamed", { name: title })}
                onPress={() =>
                  open(title, (fresh) =>
                    startKiosk(orgSlug, { from: { kind: "place", id }, fresh }),
                  )
                }
              >
                {t("kiosks.open")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {dialog}
    </section>
  );
}

/** The kiosks of the home page. */
export const HomeKiosks = ({ orgSlug }: { orgSlug: string }) => (
  <ApiProvider key={orgSlug} orgSlug={orgSlug}>
    <HomeCards orgSlug={orgSlug} />
  </ApiProvider>
);
