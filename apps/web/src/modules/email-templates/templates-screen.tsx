"use client";

import { formatDateTime } from "@crm/core/format";
import { ArrowUpDown, HelpCircle, Search, Star } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { useLaterModuleReason } from "@/components/ui/later-module";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { NameDialog } from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import type { TemplateFolder, TemplateListPort, TemplateRow } from "./port";
import { MoveTemplateDialog, ShareTemplateDialog } from "./template-dialogs";

const ALL_MODULES = "All Modules";

type Dialog<Item> =
  | { kind: "create" }
  | { kind: "edit" | "clone" | "move" | "share" | "delete"; item: Item }
  | { kind: "folder-new" }
  | { kind: "folder-rename" | "folder-delete"; folder: TemplateFolder };

const TABS = ["email", "inventory"] as const;
export type TemplateType = (typeof TABS)[number];

/** What differs between the kinds of templates. */
export interface TemplateKind<Item extends TemplateRow> {
  type: TemplateType;
  modules: readonly string[];
  /** The folders everybody has, in their order. */
  folders: readonly { id: string; label: string; holds: (item: Item) => boolean }[];
  nameOf?: (item: Item) => string;
  /** Follows the module under the name. */
  noteOf?: (item: Item) => string;
  hasStats?: boolean;
  canChange?: (item: Item) => boolean;
  canShare?: (item: Item) => boolean;
  /** Sharing also says who may change the template, and knows groups. */
  sharesEditing?: boolean;
  deleteMessage?: (item: Item) => string | null;
  /** More entries of the row's menu; each runs one change. */
  actions?: (item: Item) => readonly {
    id: string;
    label: string;
    isDisabled?: boolean;
    run: () => Promise<unknown>;
  }[];
  create: (props: {
    folderId: string | null;
    onSaved: () => void;
    onClose: () => void;
  }) => ReactNode;
  edit: (props: { id: string; onSaved: () => void; onClose: () => void }) => ReactNode;
}

/** The list of one kind of templates: folders, favourites, search and the menu of each row. */
export function TemplatesScreen<Item extends TemplateRow>({
  port,
  kind,
}: {
  port: TemplateListPort<Item>;
  kind: TemplateKind<Item>;
}) {
  const t = useUiTranslations();
  const laterReason = useLaterModuleReason();
  const display = useMetadataDisplayAdapter();
  const orgFormat = useFormat();
  const nameOf = (item: Item) => kind.nameOf?.(item) ?? item.name;
  const [dialog, setDialog] = useState<Dialog<Item> | null>(null);
  const [folders, setFolders] = useState<readonly TemplateFolder[]>([]);
  const [templates, setTemplates] = useState<readonly Item[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selectedFolder, setSelectedFolder] = useState<string>("all");
  const [selectedModule, setSelectedModule] = useState<string>(ALL_MODULES);
  const [searchQuery, setSearchQuery] = useState<string>("");

  const load = useCallback(async () => {
    try {
      const result = await port.list();
      setFolders(result.folders);
      setTemplates(result.templates);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [port]);
  useEffect(() => {
    void load();
  }, [load]);

  const canChange = (item: Item) => kind.canChange?.(item) ?? true;
  const note = (item: Item) => {
    const text = kind.noteOf?.(item);
    return text ? ` · ${text}` : "";
  };
  const close = () => setDialog(null);
  /** Runs one change, then shows the stored state again, also when it failed. */
  async function run(work: () => Promise<unknown>) {
    try {
      await work();
    } catch (failure) {
      toast({ variant: "danger", title: t(documentErrorKey(failure)) });
    }
    await load();
  }

  const needle = searchQuery.trim().toLocaleLowerCase();
  const standard = kind.folders.find(({ id }) => id === selectedFolder);
  const filteredTemplates = (templates ?? []).filter(
    (item) =>
      (standard ? standard.holds(item) : item.folderId === selectedFolder) &&
      (selectedModule === ALL_MODULES || item.module === selectedModule) &&
      nameOf(item).toLocaleLowerCase().includes(needle),
  );

  const folderButton = (id: string, label: string) => (
    <button
      type="button"
      aria-current={selectedFolder === id ? "page" : undefined}
      onClick={() => setSelectedFolder(id)}
      className={`block w-full min-w-0 truncate rounded-md px-3 py-2 text-left text-sm transition-colors ${
        selectedFolder === id
          ? "bg-surface-hover font-semibold text-text"
          : "text-text-muted hover:bg-surface-hover hover:text-text"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div
      className="flex flex-col rounded-lg border border-border bg-surface shadow-xs"
      data-templates={kind.type}
    >
      {dialog ? (
        <TemplateDialog
          dialog={dialog}
          port={port}
          kind={kind}
          folders={folders}
          currentFolder={folders.some((f) => f.id === selectedFolder) ? selectedFolder : null}
          onClose={close}
          onChanged={load}
          onFolderDeleted={(id) => selectedFolder === id && setSelectedFolder("all")}
        />
      ) : null}
      {/* Templates Header */}
      <div className="flex flex-col gap-4 border-b border-border p-4 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-6">
          <h1 className="text-xl font-bold text-text">{t("modules.templates.templates")}</h1>
          {/* Type Tabs Strip */}
          <nav
            aria-label={t("modules.templates.types")}
            className="flex items-center gap-4 text-sm"
          >
            {TABS.map((type) => (
              <a
                key={type}
                href={`?type=${type}`}
                role="tab"
                aria-selected={kind.type === type}
                aria-current={kind.type === type ? "page" : undefined}
                className={`pb-1 font-semibold transition-colors ${
                  kind.type === type
                    ? "border-b-2 border-primary text-text"
                    : "text-text-muted hover:text-text"
                }`}
              >
                {t(`modules.templates.${type}`)}
              </a>
            ))}
            <button
              type="button"
              role="tab"
              aria-selected={false}
              aria-disabled="true"
              data-later-module="M10"
              title={laterReason}
              aria-description={laterReason}
              onClick={(e) => e.preventDefault()}
              className="cursor-default pb-1 text-text-muted transition-colors hover:text-text"
            >
              {t("modules.templates.merge")}
            </button>
          </nav>
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Module Selector */}
          <div className="flex items-center">
            <select
              aria-label={t("modules.templates.allModules")}
              value={selectedModule}
              onChange={(e) => setSelectedModule(e.target.value)}
              className="rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-text focus:border-primary focus:outline-hidden"
            >
              {[ALL_MODULES, ...kind.modules].map((m) => (
                <option key={m} value={m}>
                  {m === ALL_MODULES
                    ? t("modules.templates.allModules")
                    : display.getModulePlural(m)}
                </option>
              ))}
            </select>
          </div>

          {/* Search Template Input */}
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-2.5 size-4 text-text-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label={t("modules.templates.search")}
              placeholder={t("modules.templates.search")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-48 rounded-md border border-border bg-surface py-1.5 pl-8 pr-3 text-sm text-text placeholder:text-text-placeholder focus:border-primary focus:outline-hidden md:w-56"
            />
          </div>

          {/* Context Help Triangle / Icon */}
          <button
            type="button"
            aria-label={t("modules.templates.help")}
            aria-disabled="true"
            data-later-module="M10"
            title={laterReason}
            aria-description={laterReason}
            onClick={(e) => e.preventDefault()}
            className="inline-flex size-8 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text"
          >
            <HelpCircle className="size-4" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {/* Main Content: Folder Pane + Templates Table */}
      <div className="flex min-h-[500px] flex-col md:flex-row">
        {/* Template Folders Left Pane */}
        <aside
          aria-label={t("modules.templates.folders")}
          className="flex w-full shrink-0 flex-col justify-between border-b border-border p-4 md:w-60 md:border-b-0 md:border-r lg:w-64"
        >
          <div className="flex flex-col gap-3">
            {/* New Template Button */}
            <button
              type="button"
              aria-label={t("modules.templates.new")}
              onClick={() => setDialog({ kind: "create" })}
              className="inline-flex w-full items-center justify-center rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-text transition-colors hover:bg-primary-hover"
            >
              {t("modules.templates.new")}
            </button>

            {/* Folder Links */}
            <ul className="flex flex-col gap-1">
              {kind.folders.map(({ id, label }) => (
                <li key={id}>{folderButton(id, label)}</li>
              ))}
            </ul>
            <div className="flex items-center justify-between border-t border-border pt-3">
              <h2 className="px-3 text-sm font-semibold">{t("modules.templates.myFolders")}</h2>
              <Button variant="ghost" size="sm" onPress={() => setDialog({ kind: "folder-new" })}>
                {t("modules.templates.newFolder")}
              </Button>
            </div>
            <ul aria-label={t("modules.templates.myFolders")} className="flex flex-col gap-1">
              {folders.map((folder) => (
                <li key={folder.id} className="flex items-center">
                  {folderButton(folder.id, folder.name)}
                  {folder.isMine ? (
                    <MenuTrigger>
                      <Button
                        variant="icon"
                        size="compact"
                        aria-label={t("modules.templates.actionsOf", { name: folder.name })}
                      >
                        <Icons.ellipsis className="size-4" />
                      </Button>
                      <Menu
                        aria-label={t("modules.templates.actionsOf", { name: folder.name })}
                        onAction={(key) =>
                          setDialog({ kind: key as "folder-rename" | "folder-delete", folder })
                        }
                      >
                        <MenuItem id="folder-rename">{t("modules.templates.rename")}</MenuItem>
                        <MenuItem id="folder-delete">{t("modules.templates.delete")}</MenuItem>
                      </Menu>
                    </MenuTrigger>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>

          {/* Folder Reorder Icon */}
          <div className="mt-4 flex items-center justify-end border-t border-border pt-2 text-text-muted">
            <button
              type="button"
              aria-label={t("modules.templates.reorder")}
              aria-disabled="true"
              data-later-module="M10"
              title={laterReason}
              aria-description={laterReason}
              onClick={(e) => e.preventDefault()}
              className="inline-flex size-7 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text"
            >
              <ArrowUpDown className="size-4" strokeWidth={1.5} />
            </button>
          </div>
        </aside>

        {/* Templates Table Area */}
        <div className="min-w-0 flex-1 overflow-x-auto">
          {failed ? (
            <div role="alert" className="flex items-center gap-3 p-4 text-sm text-danger">
              {t("modules.templates.loadFailed")}
              <Button variant="secondary" size="sm" onPress={() => void load()}>
                {t("modules.templates.tryAgain")}
              </Button>
            </div>
          ) : null}
          {templates === null && !failed ? <Spinner /> : null}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <span className="sr-only">{t("modules.templates.selection")}</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={t("modules.templates.selectAll")}
                      disabled
                      aria-disabled="true"
                      data-later-module="M10"
                      title={laterReason}
                      aria-description={laterReason}
                      className="size-4 rounded border-border"
                    />
                  </div>
                </TableHead>
                <TableHead>{t("modules.templates.name")}</TableHead>
                <TableHead>{t("modules.templates.modified")}</TableHead>
                <TableHead>{t("modules.templates.lastUsed")}</TableHead>
                {kind.hasStats ? <TableHead>{t("modules.templates.stats")}</TableHead> : null}
                <TableHead>
                  <span className="sr-only">{t("modules.templates.rowActions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody
              columnCount={kind.hasStats ? 6 : 5}
              emptyMessage={templates === null ? "" : t("modules.templates.empty")}
            >
              {filteredTemplates.map((item) => (
                <TableRow key={item.id}>
                  {/* Select + Favorite */}
                  <TableCell>
                    <div className="flex w-8 items-center gap-2">
                      <button
                        type="button"
                        aria-label={t(
                          item.isFavorite
                            ? "modules.templates.unfavorite"
                            : "modules.templates.favorite",
                          { name: nameOf(item) },
                        )}
                        aria-pressed={item.isFavorite}
                        onClick={() => void run(() => port.setFavorite(item.id, !item.isFavorite))}
                        className="inline-flex size-6 items-center justify-center rounded text-text-muted hover:text-text"
                      >
                        <Star
                          className="size-4"
                          strokeWidth={1.5}
                          fill={item.isFavorite ? "currentColor" : "none"}
                        />
                      </button>
                    </div>
                  </TableCell>

                  {/* Template Name + Module Secondary Text */}
                  <TableCell>
                    <div className="flex flex-col">
                      <button
                        type="button"
                        onClick={() => setDialog({ kind: "edit", item })}
                        disabled={!canChange(item)}
                        className="text-left font-semibold text-text enabled:hover:underline"
                      >
                        {nameOf(item)}
                      </button>
                      <span className="text-xs text-text-muted">
                        {display.getModulePlural(item.module)}
                        {note(item)}
                      </span>
                    </div>
                  </TableCell>

                  {/* Modifier + Date */}
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="text-sm text-text">{item.modifiedBy}</span>
                      <span className="text-xs text-text-muted">
                        {formatDateTime(item.modifiedAt, orgFormat)}
                      </span>
                    </div>
                  </TableCell>

                  {/* Last Used */}
                  <TableCell>
                    <span className="text-sm text-text">
                      {item.lastUsedAt ? formatDateTime(item.lastUsedAt, orgFormat) : "-"}
                    </span>
                  </TableCell>

                  {kind.hasStats ? (
                    <TableCell>
                      <span className="text-sm text-text">-</span>
                    </TableCell>
                  ) : null}

                  {/* Row menu */}
                  <TableCell>
                    <div className="flex w-8 justify-end">
                      <MenuTrigger>
                        <Button
                          variant="icon"
                          size="compact"
                          aria-label={t("modules.templates.actionsOf", { name: nameOf(item) })}
                        >
                          <Icons.ellipsis className="size-4" />
                        </Button>
                        <Menu
                          aria-label={t("modules.templates.actionsOf", { name: nameOf(item) })}
                          onAction={(key) => {
                            const action = kind.actions?.(item).find(({ id }) => id === key);
                            if (action) void run(action.run);
                            else
                              setDialog({
                                kind: key as "edit" | "clone" | "move" | "share" | "delete",
                                item,
                              });
                          }}
                        >
                          <MenuItem id="edit" isDisabled={!canChange(item)}>
                            {t("modules.templates.edit")}
                          </MenuItem>
                          <MenuItem id="clone">{t("modules.templates.clone")}</MenuItem>
                          <MenuItem id="move" isDisabled={!canChange(item)}>
                            {t("modules.templates.move")}
                          </MenuItem>
                          <MenuItem
                            id="share"
                            isDisabled={!canChange(item) || kind.canShare?.(item) === false}
                          >
                            {t("modules.templates.share")}
                          </MenuItem>
                          {(kind.actions?.(item) ?? []).map(({ id, label, isDisabled }) => (
                            <MenuItem key={id} id={id} isDisabled={isDisabled ?? false}>
                              {label}
                            </MenuItem>
                          ))}
                          <MenuItem id="delete" variant="danger" isDisabled={!canChange(item)}>
                            {t("modules.templates.delete")}
                          </MenuItem>
                        </Menu>
                      </MenuTrigger>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}

function TemplateDialog<Item extends TemplateRow>({
  dialog,
  port,
  kind,
  folders,
  currentFolder,
  onClose,
  onChanged,
  onFolderDeleted,
}: {
  dialog: Dialog<Item>;
  port: TemplateListPort<Item>;
  kind: TemplateKind<Item>;
  folders: readonly TemplateFolder[];
  /** The open folder of one's own; a new template is put into it. */
  currentFolder: string | null;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onFolderDeleted: (id: string) => void;
}) {
  const t = useUiTranslations();
  const nameOf = (item: Item) => kind.nameOf?.(item) ?? item.name;
  const saved = () => {
    onClose();
    void onChanged();
  };
  const [error, setError] = useState<string | null>(null);
  /** Keeps the confirmation open with the reason when the deletion fails. */
  async function remove(work: () => Promise<void>) {
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError(t(documentErrorKey(failure)));
      throw failure;
    }
    void onChanged();
  }
  switch (dialog.kind) {
    case "create":
      return kind.create({ folderId: currentFolder, onClose, onSaved: saved });
    case "edit":
      return kind.edit({ id: dialog.item.id, onClose, onSaved: saved });
    case "clone":
      return (
        <NameDialog
          title={t("modules.templates.cloneTitle")}
          initial={t("modules.templates.copyOf", { name: nameOf(dialog.item) }).slice(0, 200)}
          submitLabel={t("modules.templates.clone")}
          onSubmit={async (name) => {
            await port.clone(dialog.item.id, name);
            await onChanged();
          }}
          onClose={onClose}
        />
      );
    case "move":
      return (
        <MoveTemplateDialog
          port={port}
          item={dialog.item}
          name={nameOf(dialog.item)}
          folders={folders}
          onDone={onChanged}
          onClose={onClose}
        />
      );
    case "share":
      return (
        <ShareTemplateDialog
          port={port}
          item={dialog.item}
          name={nameOf(dialog.item)}
          withEditing={kind.sharesEditing}
          onDone={onChanged}
          onClose={onClose}
        />
      );
    case "folder-new":
      return (
        <NameDialog
          title={t("modules.templates.newFolder")}
          submitLabel={t("modules.templates.createFolder")}
          onSubmit={async (name) => {
            await port.createFolder(name);
            await onChanged();
          }}
          onClose={onClose}
        />
      );
    case "folder-rename":
      return (
        <NameDialog
          title={t("modules.templates.renameFolder")}
          initial={dialog.folder.name}
          submitLabel={t("modules.templates.rename")}
          onSubmit={async (name) => {
            await port.renameFolder(dialog.folder.id, name);
            await onChanged();
          }}
          onClose={onClose}
        />
      );
    case "delete":
    case "folder-delete": {
      const template = "item" in dialog;
      const { id } = "item" in dialog ? dialog.item : dialog.folder;
      const name = "item" in dialog ? nameOf(dialog.item) : dialog.folder.name;
      return (
        <ConfirmDialog
          isOpen
          tone="danger"
          onOpenChange={(open) => !open && onClose()}
          title={t(
            template ? "modules.templates.deleteTitle" : "modules.templates.deleteFolderTitle",
          )}
          message={
            ("item" in dialog ? kind.deleteMessage?.(dialog.item) : null) ??
            t(
              template
                ? "modules.templates.deleteMessage"
                : "modules.templates.deleteFolderMessage",
              { name },
            )
          }
          confirmLabel={t("modules.templates.delete")}
          cancelLabel={t("common.actions.cancel")}
          errorMessage={error}
          onConfirm={() =>
            remove(async () => {
              if (template) return port.remove(id);
              await port.removeFolder(id);
              onFolderDeleted(id);
            })
          }
        />
      );
    }
  }
}
