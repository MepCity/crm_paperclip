"use client";

import { formatDateTime } from "@crm/core/format";
import type { RecycleBinEntry } from "@crm/core/records";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useFormat } from "@/lib/format-context";
import { useStableTranslations } from "@/lib/records/use-stable-translations";
import { type BinActions, type BinSearch, initialBinSearch } from "./contracts";
import { RecycleBin } from "./recycle-bin";

const perPage = 30;

export function RecycleBinPage({ actions }: { actions: BinActions }) {
  const orgFormat = useFormat();
  const t = useStableTranslations();
  const [data, setData] = useState<{ entries: readonly RecycleBinEntry[]; total: number }>({
    entries: [],
    total: 0,
  });
  const [query, setQuery] = useState({ search: initialBinSearch, page: 1 });
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [confirmation, setConfirmation] = useState<{
    action: "delete" | "empty";
    ids: string[];
  } | null>(null);
  const locked = useRef(false);
  const generation = useRef(0);
  const load = useCallback(async () => {
    const request = ++generation.current;
    setBusy(true);
    setError(null);
    try {
      const result = await actions.list(query.search, query.page, perPage);
      if (request !== generation.current) return;
      if (result.status === "error") {
        setError([result.message, ...Object.values(result.fieldErrors ?? {}).flat()].join(" "));
        setData({ entries: [], total: 0 });
      } else if (query.page > 1 && result.entries.length === 0) {
        setQuery((old) => ({ ...old, page: Math.max(1, Math.ceil(result.total / perPage)) }));
      } else setData(result);
    } catch {
      if (request === generation.current) {
        setError(t("recordUi.recycleBin.loadFailed"));
        setData({ entries: [], total: 0 });
      }
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }, [actions, query, t]);
  useEffect(() => {
    void load();
    return () => {
      generation.current++;
    };
  }, [load]);

  async function mutate(action: "restore" | "delete" | "empty", ids: string[]) {
    if (locked.current) return;
    if (action !== "empty" && ids.length === 0) {
      setError(t("recordUi.recycleBin.selectOne"));
      return;
    }
    locked.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await actions.mutate(action, ids);
      if (result.status === "error") {
        const message = [result.message, ...Object.values(result.fieldErrors ?? {}).flat()].join(
          " ",
        );
        setError(message);
        throw new Error(message);
      }
      setConfirmation(null);
      setRevision((value) => value + 1);
      setNotice(
        action === "restore" ? t("recordUi.recycleBin.restored") : t("recordUi.recycleBin.deleted"),
      );
      await load();
    } catch (error) {
      setError((current) => current ?? t("recordUi.recycleBin.actionFailed"));
      throw error;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  function confirm(action: "delete" | "empty", ids: string[]) {
    setError(null);
    if (action === "delete" && !ids.length) {
      setError(t("recordUi.recycleBin.selectOne"));
      return;
    }
    setConfirmation({ action, ids: action === "empty" ? [] : ids });
  }
  return (
    <div className="flex h-160 min-h-0 flex-col gap-3">
      {error && (
        <div role="alert">
          <p>{error}</p>
          {!confirmation && (
            <Button
              variant="secondary"
              size="sm"
              isDisabled={busy}
              onPress={() => {
                void load();
              }}
            >
              {t("records.chrome.retryHistory")}
            </Button>
          )}
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {busy && <p role="status">{t("records.chrome.loadingMore")}</p>}
      <RecycleBin
        key={`${revision}:${query.page}:${JSON.stringify(query.search)}`}
        rows={data.entries.map((entry) => ({
          id: entry.id,
          name: entry.name,
          type: entry.module === "Events" ? "Meetings" : entry.module,
          deletedBy: entry.deletedByName ?? entry.deletedBy,
          deletedTime: formatDateTime(entry.deletedAt, orgFormat),
          relatedCount: entry.relatedCount ?? 0,
        }))}
        busy={busy}
        search={query.search}
        total={data.total}
        page={query.page}
        perPage={perPage}
        onPageChange={(page) => setQuery((old) => ({ ...old, page }))}
        onSearch={(search: BinSearch) => {
          setNotice(null);
          setQuery({ search, page: 1 });
        }}
        onRestore={(ids) => {
          void mutate("restore", ids).catch(() => {});
        }}
        onDelete={(ids) => confirm("delete", ids)}
        onEmpty={() => confirm("empty", [])}
      />
      <ConfirmDialog
        isOpen={confirmation !== null}
        onOpenChange={(open) => {
          if (!open) {
            setConfirmation(null);
            setError(null);
          }
        }}
        title={
          confirmation?.action === "empty"
            ? t("recordUi.recycleBin.emptyTitle")
            : t("recordUi.recycleBin.deleteTitle")
        }
        message={
          confirmation?.action === "empty"
            ? t("recordUi.recycleBin.emptyMessage")
            : t("recordUi.recycleBin.deleteMessage", { count: confirmation?.ids.length ?? 0 })
        }
        confirmLabel={t("recordUi.recycleBin.deletePermanently")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        busy={busy}
        errorMessage={error}
        onConfirm={() => (confirmation ? mutate(confirmation.action, confirmation.ids) : undefined)}
      />
    </div>
  );
}
