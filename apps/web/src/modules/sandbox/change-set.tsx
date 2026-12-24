"use client";

import { formatDateTime } from "@crm/core/format";
import type { ShownChange } from "@crm/core/sandbox";
import type { Sandbox } from "@crm/core/sandbox/model";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { deployChanges } from "./actions";
import { chooseChange, deployable } from "./chosen";
import { ACTION_TEXT, useKindText } from "./deployment-history";

const OBSTACLE = {
  files: "dataAdmin.sandbox.blockedFiles",
  record: "dataAdmin.sandbox.blockedRecord",
  removedModule: "dataAdmin.sandbox.blockedRemovedModule",
  inUse: "dataAdmin.sandbox.blockedInUse",
  missing: "dataAdmin.sandbox.blockedMissing",
} as const;

export function ChangeSet({
  orgSlug,
  sandbox,
  changes,
}: {
  orgSlug: string;
  sandbox: Sandbox;
  changes: readonly ShownChange[];
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const router = useRouter();
  const kindText = useKindText();
  const display = useMetadataDisplayAdapter();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [note, setNote] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const byId = useMemo(() => new Map(changes.map((change) => [change.id, change])), [changes]);
  const ready = useMemo(() => deployable(changes), [changes]);
  // After a refresh a change can be gone or be stopped by something new.
  const chosen = [...picked].filter((id) => ready.has(id));
  const conflicts = chosen.some((id) => byId.get(id)?.conflict);
  const choose = (id: string, on: boolean) => {
    setDone(null);
    setPicked((before) => chooseChange(changes, before, id, on));
  };

  const remarks = (change: ShownChange): string[] => [
    ...(change.allowed ? [] : [t("dataAdmin.sandbox.notAllowed")]),
    ...change.obstacles.map(({ reason, items }) =>
      t(OBSTACLE[reason], {
        items: items.map((name) => name || t("dataAdmin.sandbox.somebody")).join(", "),
      }),
    ),
    ...(change.conflict ? [t("dataAdmin.sandbox.conflict")] : []),
    ...(change.needs.length
      ? [
          t("dataAdmin.sandbox.needs", {
            items: change.needs.map((id) => byId.get(id)?.name ?? "").join(", "),
          }),
        ]
      : []),
    ...(change.incomplete
      ? [
          t(
            change.kind === "variable"
              ? "dataAdmin.sandbox.variableValue"
              : "dataAdmin.sandbox.incomplete",
          ),
        ]
      : []),
  ];

  async function deploy() {
    setError(null);
    setDone(null);
    try {
      const result = await deployChanges(orgSlug, sandbox.id, {
        changes: chosen.map((id) => ({ id, state: byId.get(id)?.state ?? "" })),
        overwrite: conflicts && overwrite,
        note,
      });
      if (result.status === "error")
        setError(Object.values(result.fieldErrors ?? {}).flat()[0] ?? result.message);
      else {
        setDone(result.count ?? 0);
        setPicked(new Set());
        setOverwrite(false);
        setNote("");
      }
      router.refresh();
    } catch {
      setError(t("common.error"));
    } finally {
      setAsking(false);
    }
  }

  return (
    <section className="rounded-lg border border-border bg-surface p-6 shadow-xs">
      <Link href={`/crm/${orgSlug}/settings/sandbox`}>{t("dataAdmin.sandbox.back")}</Link>
      <h2 className="mt-3 mb-1 text-xl font-semibold text-text">
        {t("dataAdmin.sandbox.changesTitle", { name: sandbox.name })}
      </h2>
      <p className="mb-4 max-w-4xl text-sm text-text-muted">
        {t("dataAdmin.sandbox.changesIntro", { time: formatDateTime(sandbox.builtAt, format) })}
      </p>
      {error && (
        <p role="alert" className="mb-4 text-sm text-danger">
          {error}
        </p>
      )}
      {done !== null && (
        <p role="status" className="mb-4 text-sm text-text">
          {t("dataAdmin.sandbox.deployed", { count: done })}
        </p>
      )}
      {changes.length === 0 ? (
        <EmptyState
          title={t("dataAdmin.sandbox.changesEmpty")}
          description={t("dataAdmin.sandbox.changesEmptyText")}
        />
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <Checkbox
                    hideLabel
                    label={t("dataAdmin.sandbox.selectAll")}
                    isDisabled={!ready.size}
                    isSelected={ready.size > 0 && chosen.length === ready.size}
                    isIndeterminate={chosen.length > 0 && chosen.length < ready.size}
                    onChange={(on) => {
                      setDone(null);
                      setPicked(on ? ready : new Set());
                    }}
                  />
                </TableHead>
                <TableHead>{t("dataAdmin.sandbox.item")}</TableHead>
                <TableHead>{t("dataAdmin.sandbox.type")}</TableHead>
                <TableHead>{t("dataAdmin.sandbox.module")}</TableHead>
                <TableHead>{t("dataAdmin.sandbox.change")}</TableHead>
                <TableHead>{t("dataAdmin.sandbox.remarks")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {changes.map((change) => (
                <TableRow key={change.id}>
                  <TableCell>
                    <Checkbox
                      hideLabel
                      label={t("dataAdmin.sandbox.select", { name: change.name })}
                      isDisabled={!ready.has(change.id)}
                      isSelected={picked.has(change.id) && ready.has(change.id)}
                      onChange={(on) => choose(change.id, on)}
                    />
                  </TableCell>
                  <TableCell>{change.name}</TableCell>
                  <TableCell>{kindText(change.kind)}</TableCell>
                  <TableCell>
                    {change.module ? display.getModulePlural(change.module) : "—"}
                  </TableCell>
                  <TableCell>{t(ACTION_TEXT[change.action])}</TableCell>
                  <TableCell>
                    {remarks(change).map((remark) => (
                      <span key={remark} className="block text-text-muted">
                        {remark}
                      </span>
                    ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="mt-5 max-w-xl space-y-4">
            {conflicts && (
              <Checkbox
                label={t("dataAdmin.sandbox.overwrite")}
                isSelected={overwrite}
                onChange={setOverwrite}
              />
            )}
            <TextField
              label={t("dataAdmin.sandbox.noteLabel")}
              maxLength={500}
              value={note}
              onChange={setNote}
            />
            <div className="flex items-center gap-4">
              <Button
                isDisabled={!chosen.length || (conflicts && !overwrite)}
                onPress={() => setAsking(true)}
              >
                {t("dataAdmin.sandbox.deploy")}
              </Button>
              <span className="text-sm text-text-muted">
                {t("dataAdmin.sandbox.chosen", { count: chosen.length })}
              </span>
            </div>
          </div>
        </>
      )}
      <ConfirmDialog
        isOpen={asking}
        onOpenChange={setAsking}
        title={t("dataAdmin.sandbox.deployTitle", { count: chosen.length })}
        message={t("dataAdmin.sandbox.deployText")}
        confirmLabel={t("dataAdmin.sandbox.deploy")}
        cancelLabel={t("dataAdmin.sandbox.cancel")}
        onConfirm={deploy}
      />
    </section>
  );
}
