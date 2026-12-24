"use client";

import { formatDateTime } from "@crm/core/format";
import { type AbmOverview, type AbmSegment, isCalculating } from "@crm/core/records/abm";
import type { AbmRights } from "@crm/core/records/abm-service";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { Problems } from "@/modules/scoring-rules/problems";
import { type AbmResult, deleteAbmSegment, recalculateAbm } from "./actions";
import { FigureTiles, panel, SegmentLabels, useFigures, useProgress } from "./parts";
import { SegmentDialog } from "./segment-dialog";

export function AbmOverviewScreen({
  orgSlug,
  overview: { settings, figures, labels, segments },
  rights,
}: {
  orgSlug: string;
  overview: AbmOverview;
  rights: AbmRights;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const { number, money, rate } = useFigures();
  const [open, setOpen] = useState<{ segment?: AbmSegment } | null>(null);
  const [asked, setAsked] = useState<AbmSegment | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AbmResult | null>(null);
  const base = `/crm/${orgSlug}/abm`;
  const calculating = isCalculating(settings);
  useProgress(calculating);

  async function run(work: Promise<AbmResult>) {
    setBusy(true);
    setResult(null);
    const outcome = await work.catch(
      (): AbmResult => ({ status: "error", message: t("common.error") }),
    );
    setBusy(false);
    setResult(outcome);
    router.refresh();
  }

  if (!settings)
    return (
      <section aria-label={t("abm.title")} className={`${panel} m-4 py-12 text-center`}>
        <h2 className="text-xl font-semibold text-text">{t("abm.emptyTitle")}</h2>
        <p className="mx-auto max-w-2xl text-md text-text-muted">{t("abm.intro")}</p>
        <div className="mx-auto grid max-w-4xl gap-4 py-4 sm:grid-cols-3">
          {(["map", "label", "segment"] as const).map((step) => (
            <div key={step} className="rounded-lg border border-border p-5">
              <h3 className="font-semibold">{t(`abm.steps.${step}`)}</h3>
              <p className="mt-1 text-sm text-text-muted">{t(`abm.steps.${step}Text`)}</p>
            </div>
          ))}
        </div>
        {rights.manage ? (
          <Button onPress={() => router.push(`${base}/setup`)}>{t("abm.start")}</Button>
        ) : (
          <p>{t("abm.emptyNoRight")}</p>
        )}
      </section>
    );

  const create = rights.create && settings.active && (
    <Button onPress={() => setOpen({})}>{t("abm.newSegment")}</Button>
  );
  const action = (segment: AbmSegment, label: string, onPress: () => void) => (
    <Button
      variant="ghost"
      size="sm"
      isDisabled={busy}
      aria-label={t("abm.actionNamed", { action: label, name: segment.name })}
      onPress={onPress}
    >
      {label}
    </Button>
  );
  return (
    <div className="space-y-4 p-4">
      <header className={panel}>
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-64 flex-1">
            <p className="text-md text-text-muted">{t("abm.intro")}</p>
            <p className="mt-1 text-sm" role="status">
              {!settings.active
                ? t("abm.off")
                : calculating && settings.run
                  ? t("abm.calculating", {
                      done: number(settings.run.done),
                      total: number(settings.run.total),
                    })
                  : settings.run?.finishedAt &&
                    t("abm.calculated", { time: formatDateTime(settings.run.finishedAt, format) })}
            </p>
          </div>
          {rights.manage && (
            <>
              {settings.active && (
                <Button
                  variant="secondary"
                  isDisabled={busy || calculating}
                  onPress={() => void run(recalculateAbm(orgSlug))}
                >
                  {t("abm.recalculate")}
                </Button>
              )}
              <Button variant="secondary" onPress={() => router.push(`${base}/setup`)}>
                {t("abm.setup")}
              </Button>
            </>
          )}
          {segments.length > 0 && create}
        </div>
        <Problems state={result} />
      </header>
      {settings.active && (
        <>
          <FigureTiles figures={figures} />
          <section aria-label={t("abm.segments")} className={panel}>
            <h2 className="text-lg font-semibold">{t("abm.segments")}</h2>
            {segments.length === 0 ? (
              <div className="space-y-3 py-8 text-center">
                <h3 className="font-semibold">{t("abm.noSegments")}</h3>
                <p className="text-text-muted">{t("abm.noSegmentsText")}</p>
                {create}
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("abm.name")}</TableHead>
                    <TableHead>{t("abm.labelsColumn")}</TableHead>
                    <TableHead>{t("abm.accounts")}</TableHead>
                    <TableHead>{t("abm.revenue")}</TableHead>
                    <TableHead>{t("abm.pipeline")}</TableHead>
                    <TableHead>{t("abm.wonRate")}</TableHead>
                    {(rights.edit || rights.delete) && <TableHead>{t("abm.actions")}</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {segments.map((segment) => (
                    <TableRow key={segment.id}>
                      <TableCell>
                        <Link
                          className="text-primary-hover!"
                          href={`${base}/segments/${segment.id}`}
                        >
                          {segment.name}
                        </Link>
                        {segment.description && (
                          <span className="block text-text-muted">{segment.description}</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <SegmentLabels settings={settings} labels={segment.labels} />
                      </TableCell>
                      <TableCell>{number(segment.figures.accounts)}</TableCell>
                      <TableCell>{money(segment.figures.revenue)}</TableCell>
                      <TableCell>{money(segment.figures.pipeline)}</TableCell>
                      <TableCell>{rate(segment.figures)}</TableCell>
                      {(rights.edit || rights.delete) && (
                        <TableCell>
                          {rights.edit &&
                            action(segment, t("abm.edit"), () => setOpen({ segment }))}
                          {rights.delete &&
                            action(segment, t("abm.delete"), () => setAsked(segment))}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <p className="text-sm text-text-muted">{t("abm.ownTotals")}</p>
          </section>
        </>
      )}
      {open && (
        <SegmentDialog
          orgSlug={orgSlug}
          settings={settings}
          counts={labels}
          segment={open.segment}
          onClose={() => setOpen(null)}
        />
      )}
      {asked && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("abm.delete")}
          message={t("abm.deleteText", { name: asked.name })}
          confirmLabel={t("abm.delete")}
          cancelLabel={t("abm.cancel")}
          onOpenChange={(isOpen) => !isOpen && setAsked(null)}
          onConfirm={() => {
            setAsked(null);
            void run(deleteAbmSegment(orgSlug, asked.id));
          }}
        />
      )}
    </div>
  );
}
