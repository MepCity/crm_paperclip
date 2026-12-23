"use client";

import { formatDateTime } from "@crm/core/format";
import type { Segmentation } from "@crm/core/records/segmentation";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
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
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { Problems } from "@/modules/scoring-rules/problems";
import {
  deleteSegmentation,
  publishSegmentation,
  recountSegmentation,
  type SaveResult,
  unpublishSegmentation,
} from "./actions";

const REFRESH_MS = 2000;
const isCounting = ({ run }: Segmentation) => Boolean(run && !run.finishedAt);

/** Brings the progress of a count to the page until it is done. */
function useProgress(items: readonly Segmentation[]) {
  const router = useRouter();
  const counting = items.some(isCounting);
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [counting, router]);
}

const WORK = {
  publish: publishSegmentation,
  unpublish: unpublishSegmentation,
  delete: deleteSegmentation,
} as const;

export function SegmentationList({
  orgSlug,
  items,
  canCreate,
}: {
  orgSlug: string;
  items: readonly Segmentation[];
  /** Whether two modules can be counted at all. */
  canCreate: boolean;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [asked, setAsked] = useState<{ kind: keyof typeof WORK; item: Segmentation } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SaveResult | null>(null);
  const base = `/crm/${orgSlug}/settings/segmentation`;
  useProgress(items);

  async function run(work: Promise<SaveResult>) {
    setBusy(true);
    setResult(null);
    const outcome = await work.catch(
      (): SaveResult => ({ status: "error", message: t("common.error") }),
    );
    setBusy(false);
    setResult(outcome);
    router.refresh();
  }
  const action = (item: Segmentation, label: string, onPress: () => void, off = false) => (
    <Button
      variant="ghost"
      size="sm"
      isDisabled={busy || off}
      aria-label={t("segmentation.actionNamed", { action: label, name: item.name })}
      onPress={onPress}
    >
      {label}
    </Button>
  );
  const create = (
    <Button isDisabled={!canCreate} onPress={() => router.push(`${base}/new`)}>
      {t(items.length ? "segmentation.new" : "segmentation.start")}
    </Button>
  );

  return (
    <section
      aria-label={t("segmentation.title")}
      className="min-h-screen space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-64 flex-1">
          <h2 className="text-xl font-semibold text-text">{t("segmentation.title")}</h2>
          <p className="mt-1 text-md text-text-muted">{t("segmentation.intro")}</p>
        </div>
        {items.length > 0 && create}
      </div>
      {!canCreate && <p className="text-md text-text-muted">{t("segmentation.unavailable")}</p>}
      <Problems state={result} />
      {items.length === 0 ? (
        <div className="space-y-6 py-10 text-center">
          <h3 className="text-lg font-semibold">{t("segmentation.emptyTitle")}</h3>
          <div className="mx-auto grid max-w-4xl gap-4 sm:grid-cols-3">
            {(["find", "keep", "earn"] as const).map((card) => (
              <div key={card} className="rounded-lg border border-border p-5">
                <h4 className="font-semibold">{t(`segmentation.cards.${card}`)}</h4>
                <p className="mt-1 text-sm text-text-muted">
                  {t(`segmentation.cards.${card}Text`)}
                </p>
              </div>
            ))}
          </div>
          {create}
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("segmentation.name")}</TableHead>
              <TableHead>{t("segmentation.modules")}</TableHead>
              <TableHead>{t("segmentation.status")}</TableHead>
              <TableHead>{t("segmentation.lastCount")}</TableHead>
              <TableHead>{t("segmentation.modified")}</TableHead>
              <TableHead>{t("segmentation.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody columnCount={6} emptyMessage="">
            {items.map((item) => {
              const published = item.status === "published";
              return (
                <TableRow key={item.id}>
                  <TableCell>
                    <Link href={`${base}/${item.id}`}>{item.name}</Link>
                    {item.description && (
                      <span className="block text-text-muted">{item.description}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {display.getModulePlural(item.module)} ← {display.getModulePlural(item.source)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={published ? "success" : "neutral"}>
                      {t(`segmentation.statuses.${item.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {!item.run
                      ? t("segmentation.never")
                      : !item.run.finishedAt
                        ? t("segmentation.counting", { done: item.run.done, total: item.run.total })
                        : published
                          ? t("segmentation.counted", {
                              time: formatDateTime(item.run.finishedAt, format),
                            })
                          : formatDateTime(item.run.finishedAt, format)}
                  </TableCell>
                  <TableCell>{formatDateTime(item.updatedAt, format)}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {action(item, t("segmentation.editAction"), () =>
                        router.push(`${base}/${item.id}`),
                      )}
                      {published &&
                        action(
                          item,
                          t("segmentation.recount"),
                          () => void run(recountSegmentation(orgSlug, item.id)),
                          isCounting(item),
                        )}
                      {action(
                        item,
                        t(published ? "segmentation.unpublish" : "segmentation.publish"),
                        () => setAsked({ kind: published ? "unpublish" : "publish", item }),
                      )}
                      {action(item, t("segmentation.delete"), () =>
                        setAsked({ kind: "delete", item }),
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {asked && (
        <ConfirmDialog
          isOpen
          tone={asked.kind === "publish" ? "default" : "danger"}
          title={t(`segmentation.${asked.kind}`)}
          message={t(`segmentation.${asked.kind}Text`, { name: asked.item.name })}
          confirmLabel={t(`segmentation.${asked.kind}`)}
          cancelLabel={t("segmentation.cancel")}
          onOpenChange={(open) => !open && setAsked(null)}
          onConfirm={() => {
            setAsked(null);
            void run(WORK[asked.kind](orgSlug, asked.item.id));
          }}
        />
      )}
    </section>
  );
}
