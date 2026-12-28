"use client";

import { formatDateTime } from "@crm/core/format";
import {
  type DragEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { TextField } from "@/components/ui/text-field";
import { toast } from "@/components/ui/toast";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePermissions } from "@/lib/access/permissions";
import { moduleRecordPath } from "@/lib/crm-paths";
import { createHttpDocumentsPort } from "@/lib/documents/http-port";
import { useFormat } from "@/lib/format-context";
import { saveBlob } from "@/lib/save-blob";
import { DetailsPanel } from "./details-panel";
import { MoveDialog, NameDialog, PreviewDialog, ShareDialog } from "./document-dialogs";
import { DocumentIcon } from "./document-icon";
import { documentErrorKey } from "./errors";
import {
  ACCEPTED_FILES,
  FILE_FILTERS,
  type FileFilter,
  fileCategory,
  formatSize,
} from "./file-types";
import { useDocumentName } from "./item-label";
import type {
  DocumentFolder,
  DocumentItem,
  DocumentLevel,
  DocumentSort,
  DocumentsPort,
} from "./port";
import { DOCUMENT_SEARCH } from "./port";
import { UploadList } from "./upload-list";
import { useFolderParam } from "./use-folder-param";
import { useUploads } from "./use-uploads";
import "./documents.css";

const TRASH = "trash";
const PHONE_WIDTH = "(width < 48rem)";
const SEARCH_DELAY_MS = 300;

function subscribePhoneWidth(onChange: () => void) {
  const media = window.matchMedia?.(PHONE_WIDTH);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}
const SORTS = [
  "name-asc",
  "name-desc",
  "modifiedAt-desc",
  "modifiedAt-asc",
  "createdAt-desc",
  "createdAt-asc",
  "size-asc",
  "size-desc",
] as const;
type SortKey = (typeof SORTS)[number];
const VIEWS = ["list", "compact", "thumbnails"] as const;
type ViewKey = (typeof VIEWS)[number];
const COLUMNS = ["createdAt"] as const;
type Column = (typeof COLUMNS)[number];

type Dialog =
  | { kind: "folder"; parentId: string | null }
  | { kind: "rename"; item: { id: string; name: string } }
  | { kind: "move"; items: readonly DocumentItem[] }
  | { kind: "share"; item: { id: string; name: string } }
  | { kind: "preview"; item: DocumentItem }
  | { kind: "delete"; ids: readonly { id: string; name: string }[] };

/** Route-level entry: binds the screen to the organization's HTTP port. */
export function DocumentsHttpScreen({ orgSlug }: { orgSlug: string }) {
  const port = useMemo(() => createHttpDocumentsPort(orgSlug), [orgSlug]);
  return <DocumentsScreen port={port} orgSlug={orgSlug} />;
}

/** Original empty-folder illustration (not the reference asset). */
function EmptyIllustration() {
  return (
    <svg width="112" height="96" viewBox="0 0 112 96" fill="none" aria-hidden="true">
      <g
        transform="rotate(-20 56 48)"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        className="text-primary"
      >
        <path d="M20 39h22l39-20v58L42 58H20z" fill="var(--color-surface)" />
        <path d="M42 39v19l39 19V19z" fill="var(--color-picture-pink)" />
        <path d="M33 58v20h12l5-16M87 33q18 15 0 30M14 68l-5 6M23 75l-2 9" />
      </g>
    </svg>
  );
}

const iconButton = "min-h-7 min-w-7 rounded px-1 text-text-muted";

/** Icon button that opens a menu of choices; the chosen ones carry a check mark. */
function ChoiceMenu<T extends string>({
  label,
  icon,
  options,
  selected,
  multiple = false,
  onChange,
}: {
  label: string;
  icon: ReactNode;
  options: readonly { id: T; label: string }[];
  selected: readonly T[];
  multiple?: boolean;
  onChange: (next: T[]) => void;
}) {
  return (
    <MenuTrigger>
      <Button variant="ghost" size="sm" aria-label={label} className={iconButton}>
        {icon}
      </Button>
      <Menu
        aria-label={label}
        selectionMode={multiple ? "multiple" : "single"}
        disallowEmptySelection={!multiple}
        selectedKeys={selected}
        onSelectionChange={(keys) =>
          onChange(
            options.map((option) => option.id).filter((id) => keys === "all" || keys.has(id)),
          )
        }
      >
        {options.map((option) => (
          <MenuItem key={option.id} id={option.id} textValue={option.label}>
            {({ isSelected }: { isSelected: boolean }) => (
              <span className="flex items-center gap-2">
                <span className="w-4">
                  {isSelected ? <Icons.check className="size-4" /> : null}
                </span>
                {option.label}
              </span>
            )}
          </MenuItem>
        ))}
      </Menu>
    </MenuTrigger>
  );
}

export function DocumentsScreen({ port, orgSlug = "" }: { port: DocumentsPort; orgSlug?: string }) {
  const t = useUiTranslations();
  const phone = useSyncExternalStore(
    subscribePhoneWidth,
    () => window.matchMedia?.(PHONE_WIDTH).matches ?? false,
    () => false,
  );
  const nameOf = useDocumentName();
  const orgFormat = useFormat();
  const canCreateTeamFolder = usePermissions()?.features.documents.createTeamFolder ?? true;
  const locale = orgFormat.language ?? orgFormat.locale;
  const dateFormat = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        month: "short",
        day: "numeric",
        timeZone: orgFormat.timeZone,
      }),
    [locale, orgFormat.timeZone],
  );
  const formatTime = (iso: string) => formatDateTime(iso, orgFormat);
  const formatBytes = (bytes: number) => formatSize(bytes, locale);

  const [folders, setFolders] = useState<readonly DocumentFolder[] | null>(null);
  const [folderParam, openFolder] = useFolderParam();
  const [items, setItems] = useState<readonly DocumentItem[]>([]);
  /** Folders above the open one, and the open one itself. */
  const [crumbs, setCrumbs] = useState<readonly { id: string; name: string }[]>([]);
  const [level, setLevel] = useState<DocumentLevel>("view");
  // What the current `items` belong to; null while something else is loading.
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  /** Raised after every change, so lists and details are read again. */
  const [revision, setRevision] = useState(0);
  const [sort, setSort] = useState<SortKey>("modifiedAt-desc");
  const [filters, setFilters] = useState<readonly FileFilter[]>([]);
  const [view, setView] = useState<ViewKey>("list");
  const [columns, setColumns] = useState<readonly Column[]>([]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [searchText, setSearchText] = useState("");
  const [query, setQuery] = useState("");
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [treeOpen, setTreeOpen] = useState(false);
  const treeId = useId();
  const treeRef = useRef<HTMLElement>(null);
  const treeToggle = useRef<HTMLButtonElement>(null);
  const detailsToggle = useRef<HTMLButtonElement>(null);
  const detailsClose = useRef<HTMLButtonElement>(null);
  const rowMenus = useRef(new Map<string, HTMLButtonElement>());
  const [detailsOrigin, setDetailsOrigin] = useState<{ button: HTMLButtonElement } | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const refresh = () => setRevision((value) => value + 1);
  const queue = useUploads(port, refresh);

  const currentId = folderParam ?? "my";
  const inTrash = currentId === TRASH;
  const searching = query !== "";
  const listKey = searching ? `search:${query}` : `folder:${currentId}`;

  useEffect(() => {
    if (!phone || !treeOpen) return;
    const tree = treeRef.current;
    const entry =
      tree?.querySelector<HTMLButtonElement>('[aria-current="true"]') ??
      tree?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    entry?.focus();
  }, [phone, treeOpen]);

  useEffect(() => {
    if (!phone || !showDetails || !detailsOrigin) return;
    // Wait for the row menu to close and restore focus to its trigger.
    const frame = requestAnimationFrame(() => detailsClose.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [phone, showDetails, detailsOrigin]);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(searchText.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchText]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` asks for a fresh read.
  useEffect(() => {
    let live = true;
    port.listFolders().then(
      (rows) => live && setFolders(rows),
      (failure) => {
        if (!live) return;
        setFolders([]);
        setError(loadErrorKey(failure));
      },
    );
    return () => {
      live = false;
    };
  }, [port, revision]);

  const root = folders?.find((folder) => folder.id === currentId);
  const rootLevel = root?.level;
  const rootName = root?.name;
  const foldersLoaded = folders !== null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` asks for a fresh read.
  useEffect(() => {
    if (!foldersLoaded) return;
    let live = true;
    const [field, direction] = sort.split("-") as [
      DocumentSort["field"],
      DocumentSort["direction"],
    ];
    async function load() {
      if (searching) return { rows: await port.search(query), path: [], level: "view" as const };
      if (inTrash) return { rows: await port.listTrash(), path: [], level: "view" as const };
      const rows = port.listItems(currentId, { field, direction });
      if (rootLevel) {
        return {
          rows: await rows,
          path: [{ id: currentId, name: rootName ?? "" }],
          level: rootLevel,
        };
      }
      // Attached before awaiting the rest, so a refused folder is reported once.
      const [listed, details] = await Promise.all([rows, port.getDetails(currentId)]);
      return {
        rows: listed,
        path: [...details.path, { id: details.id, name: details.name }],
        level: details.level,
      };
    }
    load().then(
      (next) => {
        if (!live) return;
        setItems(next.rows);
        setCrumbs(next.path);
        setLevel(next.level);
        setLoadedFor(listKey);
        setError(null);
        const present = new Set(next.rows.map((row) => row.id));
        setSelected((ids) => new Set([...ids].filter((id) => present.has(id))));
      },
      (failure) => {
        if (!live) return;
        setItems([]);
        setCrumbs([]);
        setLevel("view");
        setLoadedFor(null);
        setError(loadErrorKey(failure));
      },
    );
    return () => {
      live = false;
    };
  }, [port, listKey, sort, revision, foldersLoaded, rootLevel, rootName]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new place starts with no choice.
  useEffect(() => {
    setSelected(new Set());
    setDetailsId(null);
    setDetailsOrigin(null);
  }, [listKey]);

  function closeTree() {
    setTreeOpen(false);
    treeToggle.current?.focus({ preventScroll: true });
  }

  function go(id: string) {
    if (treeOpen) closeTree();
    setSearchText("");
    setQuery("");
    openFolder(id);
  }

  const loaded = loadedFor === listKey;
  const shown = loaded
    ? items.filter((item) => filters.length === 0 || filters.includes(fileCategory(item)))
    : [];
  const isEmpty = !error && loaded && shown.length === 0;
  const canAdd = loaded && !searching && !inTrash && level !== "view";
  const chosen = shown.filter((item) => selected.has(item.id));
  const subFolders = loaded && !searching ? items.filter((item) => item.kind === "folder") : [];
  const team = (folders ?? []).filter((folder) => folder.section === "team");
  const own = (folders ?? []).filter((folder) => folder.section !== "team");

  function report(failure: unknown) {
    toast({ variant: "danger", title: t(documentErrorKey(failure)) });
  }

  /** Runs an action on several items; a failure is reported and the list shows what is true. */
  async function onEach(
    rows: readonly { id: string }[],
    work: (id: string) => Promise<unknown>,
    done: MessageKey,
  ) {
    let failure: unknown = null;
    let count = 0;
    for (const row of rows) {
      try {
        await work(row.id);
        count++;
      } catch (error) {
        failure ??= error;
      }
    }
    if (count > 0) toast({ variant: "success", title: t(done, { count }) });
    if (failure) report(failure);
    refresh();
  }

  async function trash(rows: readonly { id: string }[]) {
    await onEach(rows, (id) => port.trash(id), "modules.documents.movedToTrash");
    if (rows.some((row) => crumbs.some((crumb) => crumb.id === row.id))) go("my");
  }

  async function download(item: DocumentItem, versionId?: string) {
    try {
      saveBlob(await port.readContent(item, versionId), item.name);
    } catch (failure) {
      report(failure);
    }
  }

  function open(item: DocumentItem) {
    if (inTrash) return;
    if (item.kind === "folder") go(item.id);
    else setDialog({ kind: "preview", item });
  }

  function details(id: string) {
    const button = rowMenus.current.get(id);
    setDetailsOrigin(phone && button ? { button } : null);
    setTreeOpen(false);
    setDetailsId(id);
    setShowDetails(true);
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    const files = [...event.dataTransfer.files];
    if (files.length === 0) return;
    if (canAdd) queue.start(files, { folderId: currentId });
    else toast({ variant: "danger", title: t("modules.documents.readOnlyFolder") });
  }

  type Action = { id: string; label: string; run: () => void; danger?: boolean };
  function actionsOf(item: DocumentItem): Action[] {
    const action = (id: string, run: () => void, danger = false): Action => ({
      id,
      label: t(`modules.documents.actions.${id}` as MessageKey),
      run,
      danger,
    });
    if (inTrash) {
      return [
        action("restore", () => void restore([item])),
        action("deleteForever", () => setDialog({ kind: "delete", ids: [item] }), true),
      ];
    }
    const file = item.kind === "file";
    const edit = item.level !== "view";
    const admin = item.level === "admin";
    const { attachment } = item;
    // A team folder found by search is managed from its own menu entries, but cannot be moved.
    const nested = item.parentId !== "";
    return [
      action("open", () => open(item)),
      ...(file ? [action("download", () => void download(item))] : []),
      ...(attachment
        ? [
            action("goToRecord", () =>
              window.location.assign(
                moduleRecordPath(orgSlug, attachment.module, attachment.recordId),
              ),
            ),
          ]
        : []),
      ...(edit && (nested || admin)
        ? [action("rename", () => setDialog({ kind: "rename", item }))]
        : []),
      ...(admin && nested
        ? [action("move", () => setDialog({ kind: "move", items: [item] }))]
        : []),
      ...(admin ? [action("share", () => setDialog({ kind: "share", item }))] : []),
      ...(file && !attachment ? [action("versions", () => details(item.id))] : []),
      action("details", () => details(item.id)),
      ...(admin ? [action("trash", () => void trash([item]), true)] : []),
    ];
  }

  async function restore(rows: readonly { id: string }[]) {
    await onEach(rows, (id) => port.restore(id), "modules.documents.restored");
  }

  const allChosen = shown.length > 0 && chosen.length === shown.length;
  const toggle = (id: string) =>
    setSelected((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const [sortField, sortDirection] = sort.split("-");
  const header = (field: "name" | "modifiedAt", label: MessageKey, className: string) => (
    <span className={className}>
      <button
        type="button"
        className="flex items-center gap-1 font-semibold"
        onClick={() =>
          setSort(
            sortField === field && sortDirection === "desc"
              ? `${field}-asc`
              : sortField === field
                ? `${field}-desc`
                : field === "name"
                  ? "name-asc"
                  : "modifiedAt-desc",
          )
        }
      >
        {t(label)}
        {sortField === field && !searching && !inTrash ? (
          sortDirection === "asc" ? (
            <Icons.columnSortAsc
              className="size-3"
              aria-label={t("modules.documents.sortedAscending")}
            />
          ) : (
            <Icons.columnSortDesc
              className="size-3"
              aria-label={t("modules.documents.sortedDescending")}
            />
          )
        ) : null}
      </button>
    </span>
  );

  const place = searching
    ? t("modules.documents.searchResults", { query })
    : inTrash
      ? t("modules.documents.trash")
      : null;
  const thumbnails = view === "thumbnails";
  const panelId = showDetails && !inTrash ? (detailsId ?? (searching ? null : currentId)) : null;
  // The panel says the same about one item and needs the room.
  const extraColumns = panelId === null ? columns : [];

  const folderTree = (
    <aside
      id={treeId}
      ref={treeRef}
      hidden={phone && !treeOpen}
      data-document-tree
      data-open={treeOpen || undefined}
      aria-label={t("modules.documents.folders")}
      className="flex w-64 shrink-0 flex-col rounded-lg border border-border bg-surface px-3 py-3"
      onKeyDown={(event) => {
        if (phone && treeOpen && !event.defaultPrevented && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closeTree();
        }
      }}
    >
      {DOCUMENT_SEARCH.shown ? (
        <div className="mb-2">
          <TextField
            label={t("modules.documents.search")}
            variant="filter-search"
            size="fill"
            type="search"
            placeholder={t("modules.documents.search")}
            value={searchText}
            onChange={setSearchText}
          />
        </div>
      ) : null}
      {own.map((folder) => (
        <FolderRow
          key={folder.id}
          name={nameOf(folder)}
          selected={!searching && currentId === folder.id}
          onSelect={() => go(folder.id)}
        />
      ))}
      <div className="mt-3 flex items-center justify-between px-1 text-xs font-semibold uppercase text-primary">
        <span>{t("modules.documents.teamFolders")}</span>
        {canCreateTeamFolder ? (
          <Button
            variant="ghost"
            size="sm"
            aria-label={t("modules.documents.addTeamFolder")}
            className={iconButton}
            onPress={() => setDialog({ kind: "folder", parentId: null })}
          >
            <CirclePlus />
          </Button>
        ) : null}
      </div>
      {team.map((folder) => (
        <FolderRow
          key={folder.id}
          name={folder.name}
          locked={folder.locked}
          selected={!searching && crumbs[0]?.id === folder.id && !inTrash}
          onSelect={() => go(folder.id)}
        />
      ))}
      {folders !== null && team.length === 0 ? (
        <p className="px-2 py-1.5 text-sm text-text-muted">
          {t("modules.documents.noTeamFolders")}
        </p>
      ) : null}
      <div className="mt-3 border-t border-border pt-3">
        <FolderRow
          name={t("modules.documents.trash")}
          selected={!searching && inTrash}
          onSelect={() => go(TRASH)}
        />
      </div>
      {/* External file-service link: destination not observed, disabled for now. */}
      <button
        type="button"
        disabled
        className="mt-auto flex items-center justify-between rounded border border-border px-2 py-2 text-left text-sm text-text-muted"
      >
        {t("modules.documents.openExternalFileService")}
        <Icons.arrowLeft className="size-4 rotate-135" aria-hidden="true" />
      </button>
    </aside>
  );
  const detailsPanel =
    panelId !== null ? (
      <DetailsPanel
        port={port}
        id={panelId}
        revision={revision}
        formatTime={formatTime}
        formatBytes={formatBytes}
        onNewVersion={(item, file) => queue.start([file], { versionOf: item.id })}
        onDownloadVersion={(item, version) => void download(item, version.id)}
        onRestored={refresh}
        closeRef={detailsClose}
        onClose={() => {
          setShowDetails(false);
          if (phone) {
            const origin = detailsOrigin?.button;
            (origin?.isConnected ? origin : detailsToggle.current)?.focus({ preventScroll: true });
          }
          setDetailsOrigin(null);
        }}
      />
    ) : null;
  const tools = (
    <aside
      data-document-tools
      aria-label={t("modules.documents.sideStrip")}
      className="flex w-16 shrink-0 flex-col items-center gap-4 border-l border-border py-3 text-xs"
    >
      <span hidden={!phone} data-document-tree-control>
        <button
          ref={treeToggle}
          type="button"
          aria-expanded={treeOpen}
          aria-controls={treeId}
          className="flex flex-col items-center gap-1 rounded p-1 text-text-muted"
          onClick={() => {
            if (treeOpen) closeTree();
            else {
              setShowDetails(false);
              setTreeOpen(true);
            }
          }}
        >
          <Icons.folder className="size-4" aria-hidden="true" />
          {t("modules.documents.folders")}
        </button>
      </span>
      <button
        ref={detailsToggle}
        type="button"
        aria-pressed={showDetails}
        disabled={inTrash}
        className={`flex flex-col items-center gap-1 rounded p-1 disabled:opacity-50 ${showDetails ? "text-primary" : "text-text-muted"}`}
        onClick={() => {
          setTreeOpen(false);
          setDetailsOrigin(null);
          setDetailsId(chosen.length === 1 ? (chosen[0]?.id ?? null) : null);
          setShowDetails((on) => !on);
        }}
      >
        <Icons.info className="size-4" aria-hidden="true" />
        {t("modules.documents.details")}
      </button>
      {/* The assistant needs an outside service, which there is none of yet. */}
      <button
        type="button"
        disabled
        className="flex flex-col items-center gap-1 p-1 text-text-muted opacity-50"
      >
        <Icons.sparkles className="size-4" aria-hidden="true" />
        {t("modules.documents.assistant")}
      </button>
    </aside>
  );

  return (
    <div
      className="flex min-h-[calc(100vh-var(--size-topbar,3.5rem))] gap-3 bg-bg p-3"
      data-documents
    >
      {!phone && folderTree}
      <div
        data-document-browser
        className="flex min-w-0 flex-1 rounded-lg border border-border bg-surface"
      >
        {phone && tools}
        {phone && folderTree}
        {phone && detailsPanel}
        <main
          className={`flex min-w-0 flex-1 flex-col ${dragging && canAdd ? "ring-2 ring-inset ring-focus-ring" : ""}`}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setDragging(false);
            }
          }}
          onDrop={drop}
        >
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
            <nav
              aria-label={t("modules.documents.breadcrumb")}
              className="flex min-w-0 flex-wrap items-center gap-1 text-sm"
            >
              <Icons.chevronRight className="size-4 text-text-muted" aria-hidden="true" />
              <span className="px-1 text-text-muted">{t("modules.documents.apps")}</span>
              {(place ? [{ id: listKey, name: place }] : crumbs).map((crumb, index, all) => (
                <span key={crumb.id} className="flex items-center gap-1">
                  <Icons.chevronRight className="size-4 text-text-muted" aria-hidden="true" />
                  {index === all.length - 1 ? (
                    <span aria-current="page" className="flex items-center gap-1 font-semibold">
                      {place ?? nameOf(crumb)}
                      {!place && subFolders.length > 0 ? (
                        <MenuTrigger>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t("modules.documents.subFolders")}
                            className={iconButton}
                          >
                            <Icons.chevronDown className="size-3" aria-hidden="true" />
                          </Button>
                          <Menu
                            aria-label={t("modules.documents.subFolders")}
                            placement="bottom start"
                            onAction={(key) => go(String(key))}
                          >
                            {subFolders.map((folder) => (
                              <MenuItem key={folder.id} id={folder.id}>
                                {nameOf(folder)}
                              </MenuItem>
                            ))}
                          </Menu>
                        </MenuTrigger>
                      ) : null}
                    </span>
                  ) : (
                    <button type="button" className="text-text-muted" onClick={() => go(crumb.id)}>
                      {nameOf(crumb)}
                    </button>
                  )}
                </span>
              ))}
            </nav>
            <div data-document-toolbar className="flex shrink-0 items-center gap-1">
              {canAdd ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    onPress={() => setDialog({ kind: "folder", parentId: currentId })}
                  >
                    {t("modules.documents.newFolder")}
                  </Button>
                  <Button size="sm" onPress={() => fileInput.current?.click()}>
                    {t("modules.documents.upload")}
                  </Button>
                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    hidden
                    accept={ACCEPTED_FILES}
                    data-testid="document-input"
                    onChange={(event) => {
                      queue.start([...(event.target.files ?? [])], { folderId: currentId });
                      event.target.value = "";
                    }}
                  />
                </>
              ) : null}
              {!searching && root?.section === "team" && root.level === "admin" ? (
                <MenuTrigger>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("modules.documents.folderActions")}
                    className={iconButton}
                  >
                    <Icons.ellipsis className="size-4" />
                  </Button>
                  <Menu
                    aria-label={t("modules.documents.folderActions")}
                    onAction={(key) => {
                      if (key === "trash") void trash([root]);
                      else setDialog({ kind: key as "rename" | "share", item: root });
                    }}
                  >
                    <MenuItem id="rename">{t("modules.documents.actions.rename")}</MenuItem>
                    <MenuItem id="share">{t("modules.documents.actions.share")}</MenuItem>
                    <MenuItem id="trash" variant="danger">
                      {t("modules.documents.actions.trash")}
                    </MenuItem>
                  </Menu>
                </MenuTrigger>
              ) : null}
              {!searching && !inTrash ? (
                <ChoiceMenu
                  label={t("modules.documents.sort")}
                  icon={<Icons.sort className="size-4" />}
                  options={SORTS.map((id) => ({
                    id,
                    label: t(`modules.documents.sorts.${id}` as MessageKey),
                  }))}
                  selected={[sort]}
                  onChange={([next]) => next && setSort(next)}
                />
              ) : null}
              <ChoiceMenu
                label={
                  filters.length > 0
                    ? t("modules.documents.filterActive", { count: filters.length })
                    : t("modules.documents.filter")
                }
                icon={
                  <Icons.filter
                    className={`size-4 ${filters.length > 0 ? "text-accent-blue" : ""}`}
                  />
                }
                multiple
                options={FILE_FILTERS.map((id) => ({
                  id,
                  label: t(`modules.documents.categories.${id}`),
                }))}
                selected={filters}
                onChange={setFilters}
              />
              <ChoiceMenu
                label={t("modules.documents.view")}
                icon={<Icons.viewTypeList className="size-4" />}
                options={VIEWS.map((id) => ({ id, label: t(`modules.documents.views.${id}`) }))}
                selected={[view]}
                onChange={([next]) => next && setView(next)}
              />
            </div>
          </header>

          <UploadList queue={queue} />

          {chosen.length > 0 ? (
            <div
              role="toolbar"
              aria-label={t("modules.documents.selectionActions")}
              className="flex items-center gap-3 border-b border-border bg-[var(--color-surface-selected)] px-4 py-2 text-sm max-md:flex-wrap"
            >
              <span>{t("modules.documents.selectedCount", { count: chosen.length })}</span>
              {inTrash ? (
                <>
                  <Button variant="secondary" size="sm" onPress={() => void restore(chosen)}>
                    {t("modules.documents.actions.restore")}
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onPress={() => setDialog({ kind: "delete", ids: chosen })}
                  >
                    {t("modules.documents.actions.deleteForever")}
                  </Button>
                </>
              ) : (
                <>
                  {chosen.every((item) => item.kind === "file") ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onPress={async () => {
                        for (const item of chosen) await download(item);
                      }}
                    >
                      {t("modules.documents.download")}
                    </Button>
                  ) : null}
                  {chosen.every((item) => item.level === "admin" && item.parentId !== "") ? (
                    <>
                      <Button
                        variant="secondary"
                        size="sm"
                        onPress={() => setDialog({ kind: "move", items: chosen })}
                      >
                        {t("modules.documents.actions.move")}
                      </Button>
                      <Button variant="danger" size="sm" onPress={() => void trash(chosen)}>
                        {t("modules.documents.actions.trash")}
                      </Button>
                    </>
                  ) : null}
                </>
              )}
            </div>
          ) : null}

          {isEmpty || error ? null : (
            <div
              data-document-columns
              className="flex items-center border-b border-border py-2 pl-4 pr-6 text-sm text-text-muted"
            >
              <span className="w-12">
                <Checkbox
                  label={t("modules.documents.selectAll")}
                  hideLabel
                  isSelected={allChosen}
                  isIndeterminate={chosen.length > 0 && !allChosen}
                  isDisabled={shown.length === 0}
                  onChange={(on) => setSelected(new Set(on ? shown.map((item) => item.id) : []))}
                />
              </span>
              {header("name", "modules.documents.name", "flex-1")}
              {extraColumns.includes("createdAt") ? (
                <span data-document-created className="w-40 font-semibold">
                  {t("modules.documents.created")}
                </span>
              ) : null}
              {header("modifiedAt", "modules.documents.lastModified", "w-48")}
              <ChoiceMenu
                label={t("modules.documents.columns")}
                icon={<CirclePlus />}
                multiple
                options={[{ id: "createdAt", label: t("modules.documents.created") }]}
                selected={columns}
                onChange={setColumns}
              />
            </div>
          )}

          {error ? (
            <p role="alert" className="px-4 py-6 text-sm text-danger">
              {t(error)}
            </p>
          ) : null}

          {isEmpty ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-text-muted">
              <EmptyIllustration />
              <p className="text-base font-semibold">
                {filters.length > 0 && items.length > 0
                  ? t("modules.documents.noMatch")
                  : t("modules.documents.empty")}
              </p>
              {canAdd ? <p className="text-sm">{t("modules.documents.dropHint")}</p> : null}
              {currentId === "my" && !searching ? (
                <p className="text-sm">{t("modules.documents.myFoldersHint")}</p>
              ) : null}
            </div>
          ) : null}

          <ul
            aria-label={t("shell.documents")}
            data-view={view}
            className={
              isEmpty || error
                ? "hidden"
                : thumbnails
                  ? "grid flex-1 grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] content-start gap-3 p-4"
                  : "flex-1"
            }
          >
            {shown.map((row) => (
              <li
                key={row.id}
                className={
                  thumbnails
                    ? "flex flex-col gap-2 rounded border border-border p-3 text-sm"
                    : `flex items-center border-b border-border pl-4 pr-6 text-base ${view === "compact" ? "py-1" : "py-4"}`
                }
              >
                <span className={thumbnails ? "" : "w-12"}>
                  <Checkbox
                    label={t("modules.documents.selectItem", { name: nameOf(row) })}
                    hideLabel
                    isSelected={selected.has(row.id)}
                    onChange={() => toggle(row.id)}
                  />
                </span>
                <div
                  className={`flex min-w-0 flex-1 items-center gap-3 ${thumbnails ? "flex-col text-center" : ""}`}
                >
                  <DocumentIcon
                    item={row}
                    className={thumbnails ? "size-16" : view === "compact" ? "size-5" : "size-7"}
                  />
                  <div className="min-w-0 max-w-full">
                    {inTrash ? (
                      <span data-document-name className="font-semibold [overflow-wrap:anywhere]">
                        {nameOf(row)}
                      </span>
                    ) : (
                      <button
                        type="button"
                        data-document-name
                        className="max-w-full text-left font-semibold text-primary [overflow-wrap:anywhere]"
                        onClick={() => open(row)}
                      >
                        {nameOf(row)}
                      </button>
                    )}
                    {view === "list" ? (
                      <div className="text-sm text-text-muted">
                        {t("modules.documents.uploadedBy", { user: row.uploadedBy })}
                      </div>
                    ) : null}
                  </div>
                </div>
                {!thumbnails && extraColumns.includes("createdAt") ? (
                  <div data-document-created className="w-40 text-sm text-text-muted">
                    {formatTime(row.createdAt)}
                  </div>
                ) : null}
                {!thumbnails ? (
                  <div data-document-modified className="w-48 text-sm text-text-muted">
                    {t("modules.documents.modifiedBy", {
                      date: dateFormat.format(new Date(row.modifiedAt)),
                      user: row.modifiedBy,
                    })}
                  </div>
                ) : null}
                <MenuTrigger>
                  <Button
                    ref={(button) => {
                      if (button) rowMenus.current.set(row.id, button);
                      else rowMenus.current.delete(row.id);
                    }}
                    variant="ghost"
                    size="sm"
                    aria-label={t("modules.documents.moreActionsFor", { name: nameOf(row) })}
                    className={iconButton}
                  >
                    <Icons.ellipsis className="size-4" />
                  </Button>
                  <Menu
                    aria-label={t("modules.documents.moreActions")}
                    tall
                    items={actionsOf(row)}
                    onAction={(key) =>
                      actionsOf(row)
                        .find((action) => action.id === key)
                        ?.run()
                    }
                  >
                    {(action: Action) => (
                      <MenuItem id={action.id} variant={action.danger ? "danger" : "default"}>
                        {action.label}
                      </MenuItem>
                    )}
                  </Menu>
                </MenuTrigger>
              </li>
            ))}
          </ul>
        </main>
        {!phone && detailsPanel}
        {!phone && tools}
      </div>

      {dialog?.kind === "folder" ? (
        <NameDialog
          title={t(
            dialog.parentId === null
              ? "modules.documents.addTeamFolder"
              : "modules.documents.newFolder",
          )}
          submitLabel={t("modules.documents.create")}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            const folder = await port.createFolder(name, dialog.parentId);
            refresh();
            if (dialog.parentId === null) go(folder.id);
          }}
        />
      ) : null}
      {dialog?.kind === "rename" ? (
        <NameDialog
          title={t("modules.documents.actions.rename")}
          initial={dialog.item.name}
          submitLabel={t("common.actions.save")}
          onClose={() => setDialog(null)}
          onSubmit={async (name) => {
            await port.rename(dialog.item.id, name);
            refresh();
          }}
        />
      ) : null}
      {dialog?.kind === "move" ? (
        <MoveDialog
          port={port}
          items={dialog.items}
          onDone={refresh}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "share" ? (
        <ShareDialog port={port} item={dialog.item} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "preview" ? (
        <PreviewDialog
          port={port}
          item={dialog.item}
          onDownload={() => void download(dialog.item)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "delete" ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(on) => !on && setDialog(null)}
          tone="danger"
          title={t("modules.documents.actions.deleteForever")}
          message={t("modules.documents.deleteForeverMessage", {
            name: dialog.ids[0]?.name ?? "",
            count: dialog.ids.length,
          })}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          onConfirm={() =>
            onEach(dialog.ids, (id) => port.deleteForever(id), "modules.documents.deletedForever")
          }
        />
      ) : null}
    </div>
  );
}

function loadErrorKey(failure: unknown): MessageKey {
  const key = documentErrorKey(failure);
  return key === "modules.documents.errors.failed" ? "modules.documents.loadError" : key;
}

function CirclePlus() {
  return (
    <span className="inline-flex size-5 items-center justify-center rounded-full border border-accent-blue text-accent-blue">
      <Icons.plus className="size-3" />
    </span>
  );
}

function FolderRow({
  name,
  locked = false,
  selected,
  onSelect,
}: {
  name: string;
  locked?: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const t = useUiTranslations();
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
      className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${
        selected ? "bg-[var(--color-surface-selected)] font-semibold" : ""
      }`}
    >
      <Icons.folder className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {locked ? (
        <Icons.lock className="size-3.5" aria-label={t("modules.documents.locked")} />
      ) : null}
    </button>
  );
}
