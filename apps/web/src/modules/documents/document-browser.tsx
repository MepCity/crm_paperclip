"use client";

import { useEffect, useState } from "react";
import { Icons } from "@/components/ui/icon";
import { Spinner } from "@/components/ui/spinner";
import { useUiTranslations } from "@/i18n/client-provider";
import { DocumentIcon } from "./document-icon";
import { useDocumentName } from "./item-label";
import type { DocumentItem, DocumentLevel, DocumentsPort } from "./port";

export interface BrowsedFolder {
  id: string;
  name: string;
  level: DocumentLevel;
}

export interface DocumentBrowserProps {
  port: DocumentsPort;
  /** Folder that is open now; null is the list of all folders. */
  onFolderChange?: (folder: BrowsedFolder | null) => void;
  /** Leave these out, for example the item being moved. */
  hiddenIds?: ReadonlySet<string>;
  /** Shows files to pick; without it only folders are listed. */
  files?: { selected: readonly DocumentItem[]; onToggle: (item: DocumentItem) => void };
  /** Leaves out the files that belong to records. */
  teamOnly?: boolean;
}

/** Small folder list with a path, for choosing a place or a file inside a dialog. */
export function DocumentBrowser({
  port,
  onFolderChange,
  hiddenIds,
  files,
  teamOnly = false,
}: DocumentBrowserProps) {
  const t = useUiTranslations();
  const nameOf = useDocumentName();
  const [path, setPath] = useState<readonly BrowsedFolder[]>([]);
  const [rows, setRows] = useState<readonly (BrowsedFolder | DocumentItem)[] | null>(null);
  const [failed, setFailed] = useState(false);
  const current = path[path.length - 1];
  const currentId = current?.id;

  useEffect(() => {
    let live = true;
    setRows(null);
    setFailed(false);
    const load = currentId
      ? port.listItems(currentId, { field: "name", direction: "asc" })
      : port
          .listFolders()
          .then((all) => (teamOnly ? all.filter((folder) => folder.section !== "my") : all));
    load.then(
      (next) => live && setRows(next),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [port, currentId, teamOnly]);

  function open(next: readonly BrowsedFolder[]) {
    setPath(next);
    onFolderChange?.(next[next.length - 1] ?? null);
  }

  const isFile = (row: BrowsedFolder | DocumentItem): row is DocumentItem =>
    "kind" in row && row.kind === "file";
  const visible = (rows ?? []).filter(
    (row) => !hiddenIds?.has(row.id) && (files !== undefined || !isFile(row)),
  );

  return (
    <div className="flex flex-col gap-2">
      <nav aria-label={t("modules.documents.breadcrumb")} className="flex flex-wrap text-sm">
        {[{ id: "", name: t("modules.documents.allFolders") }, ...path].map((step, index) => (
          <span key={step.id} className="flex items-center">
            {index > 0 ? (
              <Icons.chevronRight className="size-4 text-text-muted" aria-hidden="true" />
            ) : null}
            {index === path.length ? (
              <span aria-current="location" className="px-1 font-semibold">
                {nameOf(step)}
              </span>
            ) : (
              <button
                type="button"
                className="px-1 text-accent-blue"
                onClick={() => open(path.slice(0, index))}
              >
                {nameOf(step)}
              </button>
            )}
          </span>
        ))}
      </nav>
      <ul
        aria-label={t("modules.documents.folders")}
        className="h-64 overflow-auto rounded border border-border"
      >
        {rows === null && !failed ? (
          <li className="flex justify-center p-4">
            <Spinner />
          </li>
        ) : null}
        {failed ? (
          <li role="alert" className="p-3 text-sm text-danger">
            {t("modules.documents.loadError")}
          </li>
        ) : null}
        {rows !== null && visible.length === 0 ? (
          <li className="p-3 text-sm text-text-muted">{t("modules.documents.empty")}</li>
        ) : null}
        {visible.map((row) => (
          <li key={row.id} className="border-b border-border last:border-b-0">
            {isFile(row) ? (
              <label className="flex items-center gap-2 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={files?.selected.some((picked) => picked.id === row.id) ?? false}
                  onChange={() => files?.onToggle(row)}
                />
                <DocumentIcon item={row} className="size-5" />
                <span className="min-w-0 truncate">{row.name}</span>
              </label>
            ) : (
              <button
                type="button"
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-hover"
                onClick={() => open([...path, { id: row.id, name: row.name, level: row.level }])}
              >
                <DocumentIcon item={{ kind: "folder", name: "" }} className="size-5" />
                <span className="min-w-0 flex-1 truncate">{nameOf(row)}</span>
                <Icons.chevronRight className="size-4 text-text-muted" aria-hidden="true" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
