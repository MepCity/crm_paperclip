"use client";

import { formatDate } from "@crm/core/format";
import { foldCase } from "@crm/core/text";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { toast } from "@/components/ui/toast";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUserNames } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import {
  enrollRecord,
  enrollRecords,
  fetchCadences,
  fetchRecordCadences,
  unenrollRecord,
} from "./api";
import type { CadenceModule, CadenceSummary } from "./types";

export interface EnrollCadenceDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  orgSlug: string;
  module: CadenceModule;
  recordIds: readonly string[];
  /** Takes the records into the chosen cadence, or out of it. */
  mode?: "enroll" | "unenroll";
  onSuccess?: (result: { enrolledCount: number }) => void;
}

/** Runs that have come to an end are left as they are. */
const RUNNING: ReadonlySet<string> = new Set(["active", "paused"]);

export function EnrollCadenceDialog({
  isOpen,
  onOpenChange,
  orgSlug,
  module,
  recordIds,
  mode = "enroll",
  onSuccess,
}: EnrollCadenceDialogProps) {
  const t = useUiTranslations();
  const translate = useRef(t);
  translate.current = t;
  const adapter = useMetadataDisplayAdapter();
  const format = useFormat();
  const names = useUserNames();
  const queryClient = useQueryClient();
  const titleId = useId();
  const [cadences, setCadences] = useState<readonly CadenceSummary[]>([]);
  const [chosen, setChosen] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setChosen("");
    setSearch("");
    setError(null);
    setLoading(true);
    // Records stay enrolled in a cadence that was turned off, and can still be taken out of it.
    fetchCadences(orgSlug, { module, status: mode === "enroll" ? "active" : "all" })
      .then((items) => {
        if (active) setCadences(items.filter(({ status }) => status !== "draft"));
      })
      .catch((failure) => {
        if (active)
          setError(
            failure instanceof Error
              ? failure.message
              : translate.current("setup.cadences.enroll.loadFailed"),
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, orgSlug, module, mode]);

  async function enroll(): Promise<number> {
    const [only] = recordIds;
    if (recordIds.length === 1 && only) {
      await enrollRecord(orgSlug, chosen, { recordModule: module, recordId: only });
      return 1;
    }
    const { enrolled } = await enrollRecords(orgSlug, chosen, {
      recordModule: module,
      recordIds: [...recordIds],
    });
    if (!enrolled.length) throw new Error(t("setup.cadences.enroll.alreadyEnrolled"));
    return enrolled.length;
  }

  async function unenroll(): Promise<number> {
    let count = 0;
    const failures: Error[] = [];
    // A record that may not be changed does not keep the others in; a retry finds only the rest.
    for (const id of recordIds)
      try {
        const runs = await fetchRecordCadences(orgSlug, module, id);
        for (const run of runs) {
          if (run.cadenceId !== chosen || !RUNNING.has(run.status)) continue;
          await unenrollRecord(orgSlug, run.id);
          count += 1;
        }
      } catch (failure) {
        failures.push(failure instanceof Error ? failure : new Error(String(failure)));
      }
    const [first] = failures;
    if (first && recordIds.length === 1) throw first;
    if (first) {
      void queryClient.invalidateQueries({ queryKey: ["record-cadences"] });
      const counts = { count: failures.length, total: recordIds.length };
      throw new Error(`${t("records.bulk.failed", counts)} ${first.message}`);
    }
    if (count === 0) throw new Error(t("setup.cadences.enroll.notEnrolled"));
    return count;
  }

  async function submit() {
    if (!chosen || busy) return;
    setBusy(true);
    setError(null);
    try {
      const enrolledCount = await (mode === "enroll" ? enroll() : unenroll());
      void queryClient.invalidateQueries({ queryKey: ["record-cadences"] });
      onOpenChange(false);
      toast({
        variant: "success",
        title: t(
          mode === "enroll" ? "setup.cadences.enroll.enrolled" : "setup.cadences.enroll.unenrolled",
        ),
      });
      onSuccess?.({ enrolledCount });
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : t("setup.cadences.enroll.enrollFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  const wanted = foldCase(search.trim());
  const shown = cadences.filter(({ name }) => foldCase(name).includes(wanted));
  const close = () => {
    if (!busy) onOpenChange(false);
  };
  return (
    <TopAlignedModal
      isOpen={isOpen}
      isDismissable={!busy}
      aria-labelledby={titleId}
      panelStyle={{ width: "min(860px, 95vw)" }}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <form
        className="space-y-4 p-6"
        data-enroll-cadence-dialog
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-xl font-semibold text-text">
            {t("setup.cadences.enroll.chooseTitle")}
          </h2>
          <Button
            variant="icon"
            size="compact"
            aria-label={t("common.actions.close")}
            isDisabled={busy}
            onPress={close}
          >
            <Icons.close aria-hidden className="size-4" />
          </Button>
        </div>
        <TextField
          label={t("records.chrome.search")}
          hideLabel
          placeholder={t("records.chrome.search")}
          value={search}
          onChange={setSearch}
          className="w-64"
        />
        {error ? (
          <p role="alert" className="text-sm text-danger" data-part="error-banner">
            {error}
          </p>
        ) : null}
        <div className="max-h-[50vh] min-h-40 overflow-auto rounded-md border border-border">
          <table className="w-full text-left text-md">
            <thead className="bg-bg">
              <tr>
                <td className="w-10" />
                {(["name", "modules", "createdOn", "createdBy"] as const).map((column) => (
                  <th key={column} scope="col" className="px-3 py-2 font-semibold">
                    {t(`setup.cadences.enroll.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((cadence) => (
                <tr key={cadence.id} className="border-t border-border">
                  <td className="px-3 py-2">
                    <input
                      type="radio"
                      name="cadence"
                      aria-label={cadence.name}
                      checked={chosen === cadence.id}
                      disabled={busy}
                      onChange={() => setChosen(cadence.id)}
                    />
                  </td>
                  <td className="px-3 py-2">{cadence.name}</td>
                  <td className="px-3 py-2">{adapter.getModulePlural(cadence.module)}</td>
                  <td className="px-3 py-2">{formatDate(cadence.createdAt, format)}</td>
                  <td className="px-3 py-2">{names[cadence.createdBy ?? ""] ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading ? (
            <Spinner label={t("setup.cadences.enroll.loading")} />
          ) : shown.length ? null : (
            <p className="py-10 text-center text-md text-text-muted">
              {t("setup.cadences.enroll.none")}
            </p>
          )}
        </div>
        <div className="flex justify-end">
          <Button type="submit" isDisabled={!chosen} isPending={busy}>
            {t(
              mode === "enroll" ? "setup.cadences.enroll.enroll" : "setup.cadences.enroll.unenroll",
            )}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
