"use client";

import { formatNumber } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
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
import { removeSamples } from "./sample-actions";

export function SampleDataScreen({
  orgSlug,
  modules,
  count,
  kept,
}: {
  orgSlug: string;
  modules: readonly { module: string; count: number }[];
  count: number;
  kept: number;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [asking, setAsking] = useState(false);
  const [removed, setRemoved] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="max-w-3xl rounded-lg border border-border bg-surface p-6 shadow-xs">
      <h2 className="mb-2 text-(length:--text-settings-start-title) font-semibold text-text">
        {t("dataAdmin.samples.title")}
      </h2>
      {error && (
        <p role="alert" className="mb-4 text-sm text-danger">
          {error}
        </p>
      )}
      {removed !== null && (
        <p role="status" className="mb-4 text-sm text-text">
          {t("dataAdmin.samples.done", { count: removed })}
        </p>
      )}
      {count === 0 ? (
        removed === null && <p className="text-sm text-text-muted">{t("dataAdmin.samples.none")}</p>
      ) : (
        <>
          <p className="mb-3 text-sm font-semibold text-text">{t("dataAdmin.samples.question")}</p>
          <div className="mb-4 flex flex-wrap gap-3">
            <Button variant="danger" onPress={() => setAsking(true)}>
              {t("dataAdmin.samples.yes")}
            </Button>
            <Button
              variant="secondary"
              className="bg-none"
              onPress={() => router.push(`/crm/${orgSlug}/settings`)}
            >
              {t("dataAdmin.samples.cancel")}
            </Button>
          </div>
          <p className="mb-4 text-sm text-text-muted">{t("dataAdmin.samples.what", { kept })}</p>
          <Table className="mb-4">
            <TableHeader>
              <TableRow>
                <TableHead>{t("dataAdmin.samples.module")}</TableHead>
                <TableHead>{t("dataAdmin.samples.count")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody columnCount={2}>
              {[
                ...modules.map((row) => (
                  <TableRow key={row.module}>
                    <TableCell>{display.getModulePlural(row.module)}</TableCell>
                    <TableCell>{formatNumber(row.count, format)}</TableCell>
                  </TableRow>
                )),
                <TableRow key="total">
                  <TableCell>
                    <strong>{t("dataAdmin.samples.total")}</strong>
                  </TableCell>
                  <TableCell>
                    <strong>{formatNumber(count, format)}</strong>
                  </TableCell>
                </TableRow>,
              ]}
            </TableBody>
          </Table>
        </>
      )}
      <ConfirmDialog
        isOpen={asking}
        onOpenChange={setAsking}
        tone="danger"
        title={t("dataAdmin.samples.confirmTitle", { count })}
        message={t("dataAdmin.samples.confirmText")}
        confirmLabel={t("dataAdmin.samples.yes")}
        cancelLabel={t("dataAdmin.samples.cancel")}
        onConfirm={async () => {
          setError(null);
          const result = await removeSamples(orgSlug).catch(() => null);
          if (result?.status !== "success") {
            setError(result?.message ?? t("common.error"));
            return;
          }
          setRemoved(result.count);
          router.refresh();
        }}
      />
    </div>
  );
}
