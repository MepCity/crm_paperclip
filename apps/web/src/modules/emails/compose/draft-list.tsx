"use client";

import { formatDateTime } from "@crm/core/format";
import { useCallback, useEffect, useMemo, useState } from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { interfaceFormat } from "@/modules/setup/interface-format";
import { htmlToPlainText } from "../../../../../../packages/core/src/mail/html-text";
import {
  createHttpDraftsPort,
  createMemoryDraftsPort,
  type MailDraftSummary,
  type MailDraftsPort,
  onDraftsChanged,
} from "./drafts-port";
import { browserComposeOrg } from "./http-port";

export type DraftsState =
  | { status: "loading" | "error"; rows: readonly MailDraftSummary[] }
  | { status: "ready"; rows: readonly MailDraftSummary[] };

/** The signed-in person's drafts, all of them or those about one record. */
export function useDrafts(module?: string, recordId?: string, port?: MailDraftsPort): DraftsState {
  const orgSlug = browserComposeOrg();
  const source = useMemo(
    () => port ?? (orgSlug ? createHttpDraftsPort(orgSlug) : createMemoryDraftsPort()),
    [port, orgSlug],
  );
  const [state, setState] = useState<DraftsState>({ status: "loading", rows: [] });
  const [round, setRound] = useState(0);
  const reload = useCallback(() => setRound((value) => value + 1), []);
  useEffect(() => onDraftsChanged(reload), [reload]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` asks for the list again.
  useEffect(() => {
    let live = true;
    // A card whose record is not known yet must not show the drafts of other records.
    if (module && !recordId) return setState({ status: "ready", rows: [] });
    source.list(module && recordId ? { module, id: recordId } : undefined).then(
      (rows) => live && setState({ status: "ready", rows }),
      () => live && setState({ status: "error", rows: [] }),
    );
    return () => {
      live = false;
    };
  }, [source, module, recordId, round]);
  return state;
}

export function DraftList({
  state,
  emptyText,
  onOpen,
}: {
  state: DraftsState;
  emptyText: string;
  onOpen: (id: string) => void;
}) {
  const t = useUiTranslations();
  const orgFormat = interfaceFormat(useFormat());
  if (state.status !== "ready") {
    return (
      <div role={state.status === "error" ? "alert" : "status"}>
        <EmptyState
          title={t(
            state.status === "error"
              ? "modules.emails.unableToLoad"
              : "modules.emails.loadingEmails",
          )}
        />
      </div>
    );
  }
  if (state.rows.length === 0) {
    return (
      <div data-part="empty" className="py-8 text-center text-md text-text-empty">
        {emptyText}
      </div>
    );
  }
  return (
    <ul aria-label={t("modules.emails.folderDrafts")} className="divide-y divide-panel-border">
      {state.rows.map((draft) => (
        <li key={draft.id}>
          <button
            type="button"
            onClick={() => onOpen(draft.id)}
            className="flex w-full flex-col items-stretch p-3 text-left hover:bg-surface-hover"
          >
            <span className="flex items-start justify-between gap-2 text-sm">
              <span className="truncate">{draft.to || t("modules.emails.noRecipient")}</span>
              <time dateTime={draft.updatedAt} className="shrink-0 text-xs text-text-muted">
                {formatDateTime(draft.updatedAt, orgFormat)}
              </time>
            </span>
            <span className="flex items-center gap-1 truncate text-sm font-semibold">
              {draft.subject || t("modules.emails.noSubject")}
              {draft.attachmentCount > 0 ? (
                <span role="img" aria-label={t("modules.emails.hasAttachments")}>
                  <Icons.file aria-hidden className="size-4" />
                </span>
              ) : null}
            </span>
            <span className="block truncate text-xs text-text-muted">
              {htmlToPlainText(draft.bodyHtml, { maxLength: 160 })}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
