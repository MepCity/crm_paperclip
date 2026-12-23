"use client";

import type { SignalPage, SignalView } from "@crm/core/signals/model";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { SignalContent, SignalLinks, signalName } from "./signal-content";

const VIEWS = ["all", "signals", "follow_ups"] as const;
/** Cadences are the planned follow-ups; everything else came from the customer or a colleague. */
const isFollowUp = ({ source }: SignalView) => source.startsWith("cadence_");

/** The "Interactions" part of a record's timeline: its signals, newest first (ADR 0038). */
export function RecordInteractions({
  orgSlug,
  module,
  recordId,
}: {
  orgSlug: string;
  module: string;
  recordId: string;
}) {
  const t = useUiTranslations();
  const [signals, setSignals] = useState<SignalView[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<(typeof VIEWS)[number]>("all");
  const load = useCallback(
    async (cursor?: string) => {
      setFailed(false);
      const page = (await apiFetch(
        orgSlug,
        `/crm/v2.2/${encodeURIComponent(module)}/${encodeURIComponent(recordId)}/signals${cursor ? `?cursor=${cursor}` : ""}`,
      ).catch(() => null)) as SignalPage | null;
      if (!page) return setFailed(true);
      setSignals((known) => [...(cursor ? (known ?? []) : []), ...page.signals]);
      setNext(page.nextCursor);
    },
    [orgSlug, module, recordId],
  );
  useEffect(() => void load(), [load]);
  const shown = signals?.filter(
    (signal) => view === "all" || isFollowUp(signal) === (view === "follow_ups"),
  );
  const dot = (followUp: boolean) => (
    <span
      aria-hidden="true"
      className={`mr-2 inline-block size-2 rounded-full ${followUp ? "bg-primary" : "bg-success"}`}
    />
  );
  return (
    <div className="space-y-4 p-4" data-interactions>
      <div className="flex flex-wrap items-center gap-6 text-sm text-text">
        <span>
          {dot(false)}
          {t("signals.views.signals")}
        </span>
        <span>
          {dot(true)}
          {t("signals.views.follow_ups")}
        </span>
        <label className="ml-auto flex items-center gap-2">
          {t("signals.viewBy")}
          <select
            className="rounded-md border border-border bg-surface px-2 py-1"
            value={view}
            onChange={(event) => setView(VIEWS.find((one) => one === event.target.value) ?? "all")}
          >
            {VIEWS.map((one) => (
              <option key={one} value={one}>
                {t(`signals.views.${one}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {failed && (
        <p role="alert" className="text-md text-danger">
          {t("signals.loadError")}
        </p>
      )}
      {shown?.length === 0 && !next && !failed && (
        <p className="py-8 text-center text-md text-text-muted">{t("signals.noneOnRecord")}</p>
      )}
      <ul className="space-y-3">
        {shown?.map((signal) => (
          <li key={signal.id} className="border-b border-border pb-3">
            <span className="text-md font-semibold text-text">
              {dot(isFollowUp(signal))}
              {signalName(t, signal.source, signal.custom)}
            </span>
            <SignalContent orgSlug={orgSlug} signal={signal} showRecord={false} />
            <SignalLinks signal={signal} />
          </li>
        ))}
      </ul>
      {next && (
        <Button variant="secondary" size="sm" onPress={() => void load(next)}>
          {t("signals.more")}
        </Button>
      )}
    </div>
  );
}
