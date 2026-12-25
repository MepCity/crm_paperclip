"use client";

import { formatDate } from "@crm/core/format";
import { containsText, foldCase } from "@crm/core/text";
import { Pencil, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button as AriaButton } from "react-aria-components";
import type { CatalogueTag } from "@/app/crm/[orgSlug]/tags/actions";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { Icons } from "@/components/ui/icon";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { UserAvatarPlaceholder } from "@/components/ui/user-avatar-placeholder";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUtilityLabel } from "@/i18n/utility-labels";
import { useFormat } from "@/lib/format-context";
import { DEFAULT_TAG_COLOR, TAG_COLOR_PALETTE, tagContrastText } from "./tag-colors";

export interface ManageTagsPageProps {
  tags?: readonly CatalogueTag[];
  loading?: boolean;
  error?: string | null;
  canManage?: boolean;
  onCreateTags?: (names: readonly string[]) => Promise<string | null>;
  onRenameTag?: (id: string, name: string) => Promise<string | null>;
  onRecolorTag?: (id: string, color: string | null) => Promise<string | null>;
  onDeleteTag?: (id: string) => Promise<string | null>;
  onCountTag?: (id: string) => Promise<number | null>;
  /** Name of the module whose tags are being managed. Defaults to "Leads". */
  moduleName?: string;
  /** Number of tags currently used. Defaults to the catalogue size. */
  tagsUsed?: number;
  /** Total tag capacity. Defaults to 100. */
  tagsCapacity?: number;
  /** Back navigation callback (TAG-09). */
  onBack?: () => void;
  /** Help action callback (TAG-10). */
  onHelp?: () => void;
  /** New tag creation callback (TAG-11). */
  onNewTag?: () => void;
}

const POINTED_CLIP = "polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%)";

function ColorDot({ color }: { color: string | null }) {
  if (!color) {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 shrink-0">
        <circle
          cx="8"
          cy="8"
          r="6.5"
          fill="var(--color-surface)"
          stroke="var(--color-border)"
          strokeWidth="1.5"
        />
        <line
          x1="3.5"
          y1="12.5"
          x2="12.5"
          y2="3.5"
          stroke="var(--color-danger)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-block size-4 shrink-0 rounded-full border border-black/10"
      style={{ backgroundColor: color }}
    />
  );
}

function PointedTagLabel({ name, color }: { name: string; color: string | null }) {
  const foreground = tagContrastText(color);
  return (
    <span
      className="inline-flex max-w-full"
      style={color === null ? { filter: "drop-shadow(0 0 1px var(--color-border))" } : undefined}
    >
      <span
        data-tag-label=""
        className="inline-block max-w-full truncate rounded-l-sm py-0.5 pl-2.5 pr-4 text-xs font-semibold leading-5"
        style={{
          clipPath: POINTED_CLIP,
          backgroundColor: color ?? "var(--color-bg)",
          color: foreground ?? "var(--color-text)",
        }}
      >
        {name}
      </span>
    </span>
  );
}

function TagColorMenu({
  tag,
  onRecolor,
  onError,
}: {
  tag: CatalogueTag;
  onRecolor?: (id: string, color: string | null) => Promise<string | null>;
  onError: (message: string | null) => void;
}) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function pick(nextColor: string | null) {
    if (busy) return;
    setBusy(true);
    onError(null);
    try {
      const failure = (await onRecolor?.(tag.id, nextColor)) ?? null;
      if (failure) {
        onError(failure);
      } else {
        setOpen(false);
      }
    } catch {
      onError(t("recordUi.tags.updateFailed"));
    } finally {
      setBusy(false);
    }
  }

  const currentLower = tag.color?.toLowerCase() ?? null;

  return (
    <PopoverTrigger isOpen={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <AriaButton
        aria-label={t("recordUi.tags.changeColor", { name: tag.name })}
        isDisabled={busy}
        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2 py-1 text-text-muted transition-colors hover:border-text-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        <ColorDot color={tag.color} />
        <Icons.chevronDown className="size-3.5" aria-hidden />
      </AriaButton>
      <Popover
        title={t("recordUi.tags.colorPickerTitle")}
        hideTitle
        placement="bottom start"
        className="w-72 max-w-[calc(100vw-2rem)]"
      >
        <div className="mb-3 flex justify-center">
          <PointedTagLabel name={t("recordUi.tags.sampleText")} color={tag.color} />
        </div>
        <fieldset
          aria-label={t("recordUi.tags.colorPickerTitle")}
          className="m-0 grid grid-cols-8 gap-2 border-0 p-0"
        >
          {TAG_COLOR_PALETTE.map((swatch) => {
            const selected = swatch === null ? currentLower === null : currentLower === swatch;
            return (
              <button
                key={swatch ?? "none"}
                type="button"
                disabled={busy}
                aria-label={
                  swatch === null
                    ? t("recordUi.tags.noColor")
                    : t("recordUi.tags.chooseColor", { color: swatch })
                }
                aria-pressed={selected}
                data-color={swatch ?? "none"}
                onClick={() => void pick(swatch)}
                className={`relative inline-flex size-6 items-center justify-center rounded-full transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1 ${
                  selected ? "ring-2 ring-primary ring-offset-1" : ""
                }`}
                style={swatch ? { backgroundColor: swatch } : undefined}
              >
                {swatch === null ? (
                  <>
                    <ColorDot color={null} />
                    {selected ? (
                      <Icons.check
                        aria-hidden
                        data-selected-check=""
                        className="absolute size-3.5 text-text-strong"
                      />
                    ) : null}
                  </>
                ) : selected ? (
                  <Icons.check
                    aria-hidden
                    data-selected-check=""
                    className="size-3.5"
                    style={{ color: tagContrastText(swatch) }}
                  />
                ) : null}
              </button>
            );
          })}
        </fieldset>
        <div className="mt-3 border-t border-border pt-2.5">
          <label className="flex cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1 text-sm text-text hover:bg-surface-hover focus-within:ring-2 focus-within:ring-focus-ring">
            <span>{t("recordUi.tags.moreColors")}</span>
            <input
              type="color"
              disabled={busy}
              defaultValue={tag.color ?? DEFAULT_TAG_COLOR}
              ref={(input) => {
                // Only the finished choice is saved; React's onChange also fires while dragging.
                const choose = () => void pick(input?.value ?? null);
                input?.addEventListener("change", choose);
                return () => input?.removeEventListener("change", choose);
              }}
              className="h-6 w-6 cursor-pointer rounded border border-border bg-transparent p-0"
            />
          </label>
        </div>
      </Popover>
    </PopoverTrigger>
  );
}

function EditorAvatar({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  const tipId = useId();
  return (
    <span className="relative inline-flex shrink-0">
      <span
        // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard-focusable tooltip trigger without a button role
        tabIndex={0}
        role="img"
        aria-label={name}
        aria-describedby={open ? tipId : undefined}
        title={name}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
        className="inline-flex shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
      >
        <UserAvatarPlaceholder size="24px" aria-hidden />
      </span>
      {open ? (
        <span
          id={tipId}
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-text px-2 py-1 text-xs text-surface shadow-md"
        >
          {name}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Module tag catalogue page.
 */
export function ManageTagsPage({
  tags = [],
  loading = false,
  error = null,
  canManage = true,
  onCreateTags,
  onRenameTag,
  onRecolorTag,
  onDeleteTag,
  onCountTag,
  moduleName = "Leads",
  tagsUsed = tags.length,
  tagsCapacity = 100,
  onBack,
  onHelp,
  onNewTag,
}: ManageTagsPageProps) {
  const orgFormat = useFormat();
  const copy = useUtilityLabel();
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const moduleLabel = (name: string) => display.getModulePlural(name, name);
  const titleId = useId();
  const addHintId = useId();

  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [chips, setChips] = useState<{ id: number; name: string }[]>([]);
  const [chipInput, setChipInput] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const chipSeq = useRef(1);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  const [deleting, setDeleting] = useState<CatalogueTag | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const [counts, setCounts] = useState<Record<string, number>>({});
  const [counting, setCounting] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  const hasTags = tags.length > 0;
  const trimmedSearch = search.trim();
  const filteredTags = trimmedSearch
    ? tags.filter((tag) => containsText(tag.name, trimmedSearch))
    : tags;

  useEffect(() => {
    if (renamingId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingId]);

  function openAddDialog() {
    setChips([]);
    setChipInput("");
    setAddError(null);
    setAdding(true);
    onNewTag?.();
  }

  function closeAddDialog() {
    setAdding(false);
    setChips([]);
    setChipInput("");
    setAddError(null);
  }

  function appendChips(parts: readonly string[]) {
    const next = parts
      .map((part) => part.trim().normalize("NFC"))
      .filter(Boolean)
      .map((name) => ({ id: chipSeq.current++, name }));
    if (next.length) setChips((prev) => [...prev, ...next]);
  }

  function handleAddInputChange(value: string) {
    setAddError(null);
    if (value.includes(",")) {
      const segments = value.split(",");
      const tail = segments.pop() ?? "";
      appendChips(segments);
      setChipInput(tail);
    } else {
      setChipInput(value);
    }
  }

  async function submitAdd() {
    if (busy) return;
    const pending = [
      ...chips.map((chip) => chip.name),
      ...chipInput
        .split(",")
        .map((part) => part.trim().normalize("NFC"))
        .filter(Boolean),
    ];
    if (!pending.length) return;

    const invalid = pending.find((item) => [...item].length < 1 || [...item].length > 50);
    if (invalid !== undefined) {
      setAddError(t("recordUi.tags.errorLength"));
      return;
    }

    const seen = new Set<string>();
    for (const item of pending) {
      const key = foldCase(item);
      if (seen.has(key)) {
        setAddError(t("recordUi.tags.errorDuplicate", { name: item }));
        return;
      }
      seen.add(key);
    }

    const existing = new Set(tags.map((tag) => foldCase(tag.name)));
    const clash = pending.find((item) => existing.has(foldCase(item)));
    if (clash) {
      setAddError(t("recordUi.tags.errorExists", { name: clash }));
      return;
    }

    if (tagsUsed + pending.length > tagsCapacity) {
      setAddError(
        t("recordUi.tags.errorLimit", {
          capacity: tagsCapacity,
          remaining: Math.max(0, tagsCapacity - tagsUsed),
        }),
      );
      return;
    }

    setBusy(true);
    setAddError(null);
    try {
      const failure = (await onCreateTags?.(pending)) ?? null;
      if (failure) {
        setAddError(failure);
      } else {
        closeAddDialog();
        toast({ variant: "success", title: t("recordUi.tags.createdToast") });
      }
    } catch {
      setAddError(t("recordUi.tags.updateFailed"));
    } finally {
      setBusy(false);
    }
  }

  function startRename(tag: CatalogueTag) {
    setRenamingId(tag.id);
    setRenameValue(tag.name);
    setRenameError(null);
    setPageError(null);
  }

  function cancelRename() {
    setRenamingId(null);
    setRenameValue("");
    setRenameError(null);
  }

  async function submitRename(tag: CatalogueTag) {
    if (busy) return;
    const normalized = renameValue.trim().normalize("NFC");
    if (!normalized || [...normalized].length > 50) {
      setRenameError(t("recordUi.tags.errorLength"));
      return;
    }
    if (normalized === tag.name) {
      cancelRename();
      return;
    }
    const duplicate = tags.some(
      (other) => other.id !== tag.id && foldCase(other.name) === foldCase(normalized),
    );
    if (duplicate) {
      setRenameError(t("recordUi.tags.errorExists", { name: normalized }));
      return;
    }

    setBusy(true);
    setRenameError(null);
    try {
      const failure = (await onRenameTag?.(tag.id, normalized)) ?? null;
      if (failure) {
        setRenameError(failure);
      } else {
        cancelRename();
      }
    } catch {
      setRenameError(t("recordUi.tags.updateFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function loadCount(tag: CatalogueTag) {
    if (counting[tag.id]) return;
    setCounting((prev) => ({ ...prev, [tag.id]: true }));
    setPageError(null);
    try {
      const next = await onCountTag?.(tag.id);
      if (typeof next === "number") {
        setCounts((prev) => ({ ...prev, [tag.id]: next }));
      } else if (next === null) {
        setPageError(t("recordUi.tags.countFailed"));
      }
    } catch {
      setPageError(t("recordUi.tags.countFailed"));
    } finally {
      setCounting((prev) => ({ ...prev, [tag.id]: false }));
    }
  }

  const displayedPageError = pageError || error;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-auto bg-surface p-4 text-text sm:p-6">
      {/* Header row: Back arrow, Title, Module badge, Help */}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <button
            type="button"
            aria-label={copy("Back")}
            onClick={onBack}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-surface-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Icons.arrowLeft className="h-4 w-4" aria-hidden />
          </button>
          <h1 id={titleId} className="truncate text-xl font-bold text-text-strong">
            {copy("Manage Tags")}
          </h1>
          <span className="shrink-0 rounded border border-border px-2 py-0.5 text-xs font-normal text-text-muted">
            {moduleLabel(moduleName)}
          </span>
        </div>
        <button
          type="button"
          onClick={onHelp}
          aria-label={copy("Help")}
          className="inline-flex shrink-0 items-center gap-1.5 rounded px-1.5 py-1 text-sm font-normal text-text-muted transition-colors hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <Icons.info className="h-4 w-4" aria-hidden />
          <span>{copy("Help")}</span>
        </button>
      </div>

      {/* Explanatory description */}
      <p className="mt-3 text-sm text-text-muted">
        {hasTags
          ? t("recordUi.tags.populatedDescription", { module: moduleLabel(moduleName) })
          : copy(
              "Tags are keywords that help you categorize your records based on their characteristics. Tags help you sort your data and find it easily when you need it.",
            )}
      </p>

      {/* Toolbar above the table: empty state preserves its original counter; populated state adds search + New Tag + counter */}
      {hasTags ? (
        <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
          <div className="relative w-full sm:w-64">
            <Icons.filterSearch
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-text-muted"
            />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("recordUi.tags.searchPlaceholder")}
              aria-label={t("recordUi.tags.searchPlaceholder")}
              className="w-full rounded-md border border-border bg-surface py-1.5 pr-3 pl-8 text-sm text-text outline-none focus:border-primary focus:ring-1 focus:ring-focus-ring"
            />
          </div>
          <div className="ml-auto flex flex-col items-end gap-1.5">
            {canManage ? (
              <Button
                variant="primary"
                onPress={openAddDialog}
                isDisabled={loading || tagsUsed >= tagsCapacity}
              >
                {copy("New Tag")}
              </Button>
            ) : null}
            <div className="text-right text-sm text-text">
              {copy("Tags used")} : {tagsUsed} / {tagsCapacity}
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-4 text-right text-sm text-text">
          {copy("Tags used")} : {tagsUsed} / {tagsCapacity}
        </div>
      )}

      {displayedPageError && !adding && !deleting ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {displayedPageError}
        </p>
      ) : null}

      {/* Catalogue table */}
      <div className="mt-2 overflow-x-auto rounded-lg border border-border bg-surface shadow-xs">
        <table aria-label={copy("Tags table")} className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border bg-surface-hover/50 text-xs font-semibold text-text">
              <th scope="col" className="px-3 py-3 font-semibold text-text sm:px-6">
                {copy("Tag Color")}
              </th>
              <th scope="col" className="px-3 py-3 font-semibold text-text sm:px-6">
                {copy("Tag Name")}
              </th>
              <th scope="col" className="px-3 py-3 font-semibold text-text sm:px-6">
                {copy("Last Modified")}
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredTags.map((tag) => {
              const isRenaming = canManage && renamingId === tag.id;
              const editorName = tag.modifiedByName ?? tag.modifiedBy;
              const loadedCount = counts[tag.id];
              const isCounting = Boolean(counting[tag.id]);
              return (
                <tr
                  key={tag.id}
                  className="group border-b border-border last:border-b-0 hover:bg-surface-hover/40 focus-within:bg-surface-hover/40"
                >
                  <td className="px-3 py-3 align-middle sm:px-6">
                    {canManage ? (
                      <TagColorMenu tag={tag} onRecolor={onRecolorTag} onError={setPageError} />
                    ) : (
                      <span
                        role="img"
                        aria-label={tag.color ?? t("recordUi.tags.noColor")}
                        className="inline-flex items-center"
                      >
                        <ColorDot color={tag.color} />
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3 align-middle sm:px-6">
                    {isRenaming ? (
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <input
                            ref={renameInputRef}
                            type="text"
                            aria-label={copy("Tag Name")}
                            value={renameValue}
                            disabled={busy}
                            onChange={(event) => {
                              setRenameValue(event.target.value);
                              setRenameError(null);
                            }}
                            onKeyDown={(event) => {
                              if (event.nativeEvent.isComposing) return;
                              if (event.key === "Enter") {
                                event.preventDefault();
                                void submitRename(tag);
                              } else if (event.key === "Escape") {
                                event.preventDefault();
                                cancelRename();
                              }
                            }}
                            className="min-w-0 flex-1 rounded-md border border-border bg-surface px-2.5 py-1 text-sm text-text outline-none focus:border-primary focus:ring-1 focus:ring-focus-ring sm:max-w-xs"
                          />
                          <button
                            type="button"
                            aria-label={copy("Save")}
                            disabled={busy}
                            onClick={() => void submitRename(tag)}
                            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-success text-surface transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50"
                          >
                            <Icons.check className="size-4" aria-hidden />
                          </button>
                          <button
                            type="button"
                            aria-label={copy("Cancel")}
                            disabled={busy}
                            onClick={cancelRename}
                            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-text-muted transition-colors hover:bg-surface-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50"
                          >
                            <Icons.close className="size-4" aria-hidden />
                          </button>
                        </div>
                        {renameError ? (
                          <p role="alert" className="mt-1 text-xs text-danger">
                            {renameError}
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <div className="flex min-w-0 items-center gap-1.5">
                        {canManage ? (
                          <span className="inline-flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                            <button
                              type="button"
                              aria-label={t("recordUi.tags.rename", { name: tag.name })}
                              onClick={() => startRename(tag)}
                              className="inline-flex size-7 items-center justify-center rounded text-text-muted transition-colors hover:bg-surface-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                            >
                              <Pencil className="size-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-label={t("recordUi.tags.delete", { name: tag.name })}
                              onClick={() => {
                                setDeleteError(null);
                                setPageError(null);
                                setDeleting(tag);
                              }}
                              className="inline-flex size-7 items-center justify-center rounded text-text-muted transition-colors hover:bg-surface-hover hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </button>
                          </span>
                        ) : null}
                        <PointedTagLabel name={tag.name} color={tag.color} />
                        {canManage ? (
                          <button
                            type="button"
                            disabled={isCounting}
                            aria-busy={isCounting || undefined}
                            aria-label={
                              loadedCount !== undefined
                                ? t("recordUi.tags.recordCount", {
                                    name: tag.name,
                                    count: loadedCount,
                                  })
                                : t("recordUi.tags.showCount", { name: tag.name })
                            }
                            onClick={() => void loadCount(tag)}
                            className={`inline-flex shrink-0 items-center rounded border border-border bg-surface px-1.5 py-0.5 text-xs font-semibold transition-opacity hover:border-text-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                              loadedCount !== undefined
                                ? "text-text opacity-100"
                                : "text-text-muted opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                            }`}
                          >
                            {isCounting ? "…" : loadedCount !== undefined ? loadedCount : "###"}
                          </button>
                        ) : null}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 align-middle sm:px-6">
                    <div className="flex items-center gap-2">
                      <EditorAvatar name={editorName} />
                      <time dateTime={tag.modifiedAt} className="whitespace-nowrap">
                        {formatDate(tag.modifiedAt, orgFormat)}
                      </time>
                    </div>
                  </td>
                </tr>
              );
            })}
            {hasTags && !filteredTags.length ? (
              <tr>
                <td colSpan={3} className="px-6 py-8 text-center text-sm text-text-muted">
                  {copy("No Tags found")}
                </td>
              </tr>
            ) : null}
            {!hasTags ? (
              <tr>
                <td colSpan={3} className="px-6 py-8 text-center">
                  <p className="mb-4 text-sm text-text-muted">
                    {loading
                      ? copy("Loading tags…")
                      : error
                        ? copy("Unable to load tags.")
                        : copy(
                            "There are currently no available Tags. Add new Tags by clicking the button below.",
                          )}
                  </p>
                  {canManage && !loading && !error ? (
                    <Button variant="primary" onPress={openAddDialog} aria-label={copy("New Tag")}>
                      {copy("New Tag")}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {/* Add Tags dialog */}
      <DialogTrigger
        isOpen={adding}
        onOpenChange={(open) => {
          if (!open && !busy) closeAddDialog();
        }}
      >
        <Dialog title={copy("Add Tags")}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void submitAdd();
            }}
          >
            <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 focus-within:border-primary focus-within:ring-1 focus-within:ring-focus-ring">
              {chips.map((chip) => (
                <span
                  key={chip.id}
                  className="inline-flex max-w-full items-center gap-1 rounded bg-bg px-2 py-0.5 text-sm text-text"
                >
                  <span className="truncate">{chip.name}</span>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={t("recordUi.tags.removePending", { name: chip.name })}
                    onClick={() => {
                      setChips((prev) => prev.filter((item) => item.id !== chip.id));
                      setAddError(null);
                    }}
                    className="inline-flex size-4 shrink-0 items-center justify-center rounded text-text-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <Icons.close className="size-3" aria-hidden />
                  </button>
                </span>
              ))}
              <input
                type="text"
                autoFocus
                disabled={busy}
                value={chipInput}
                placeholder={copy("Enter Tags")}
                aria-label={copy("Enter Tags")}
                aria-describedby={addHintId}
                onChange={(event) => handleAddInputChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "," || event.key === "Enter") {
                    event.preventDefault();
                    if (chipInput.trim()) {
                      appendChips([chipInput]);
                      setChipInput("");
                      setAddError(null);
                    }
                  } else if (event.key === "Backspace" && chipInput === "" && chips.length > 0) {
                    setChips((prev) => prev.slice(0, -1));
                    setAddError(null);
                  }
                }}
                className="min-w-28 flex-1 bg-transparent py-0.5 text-sm text-text outline-none"
              />
            </div>
            <p id={addHintId} className="mt-1.5 text-xs text-text-muted">
              {t("recordUi.tags.separate")}
            </p>
            {addError ? (
              <p role="alert" className="mt-2 text-sm text-danger">
                {addError}
              </p>
            ) : null}
            <div className="mt-5 flex justify-end gap-3">
              <Button variant="secondary" isDisabled={busy} onPress={closeAddDialog}>
                {copy("Cancel")}
              </Button>
              <Button
                type="submit"
                isDisabled={busy || (!chips.length && !chipInput.trim())}
                isPending={busy}
              >
                {copy("Save")}
              </Button>
            </div>
          </form>
        </Dialog>
      </DialogTrigger>

      {/* Delete Tag confirmation dialog */}
      <ConfirmDialog
        title={copy("Delete Tag")}
        message={t("recordUi.tags.deleteConfirmMessage", { name: deleting?.name ?? "" })}
        confirmLabel={t("recordUi.tags.deleteConfirmButton")}
        cancelLabel={copy("Cancel")}
        tone="danger"
        isOpen={deleting !== null}
        errorMessage={deleteError}
        onOpenChange={(open) => {
          if (!open) {
            setDeleting(null);
            setDeleteError(null);
          }
        }}
        onConfirm={async () => {
          if (!deleting) return;
          setDeleteError(null);
          let failure: string | null = null;
          try {
            failure = (await onDeleteTag?.(deleting.id)) ?? null;
          } catch {
            failure = t("recordUi.tags.deleteFailed");
          }
          if (failure) {
            setDeleteError(failure);
            throw new Error(failure);
          }
          setCounts((prev) => {
            if (!(deleting.id in prev)) return prev;
            const next = { ...prev };
            delete next[deleting.id];
            return next;
          });
          toast({ variant: "success", title: t("recordUi.tags.deletedToast") });
        }}
      />
    </div>
  );
}
