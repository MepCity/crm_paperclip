"use client";

import { decodeTextFile } from "@crm/core/text";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select, SelectItem } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { TextField } from "@/components/ui/text-field";
import { accessName } from "@/i18n/access-names";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { type BrowsedFolder, DocumentBrowser } from "./document-browser";
import { documentErrorKey } from "./errors";
import { previewKind } from "./file-types";
import type { DocumentItem, DocumentLevel, DocumentShareTargets, DocumentsPort } from "./port";

export function DialogFrame({
  title,
  wide = false,
  onClose,
  children,
}: {
  title: string;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <ModalOverlay
      isOpen
      onOpenChange={(open) => !open && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4"
    >
      <Modal
        className={`${wide ? "w-full max-w-5xl" : "w-full max-w-lg"} rounded-(--radius-create-menu) bg-surface p-6 shadow-lg outline-none`}
      >
        <AriaDialog className="flex max-h-[85vh] flex-col gap-4 outline-none">
          <Heading slot="title" className="shrink-0 truncate text-xl font-bold text-text-strong">
            {title}
          </Heading>
          {children}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}

export function ErrorText({ error }: { error: MessageKey | null }) {
  const t = useUiTranslations();
  return error ? (
    <p role="alert" className="text-sm text-danger">
      {t(error)}
    </p>
  ) : null;
}

/** Runs one action; keeps the dialog open with the reason when it fails. */
export function useAction(onDone: () => void) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  async function run(work: () => Promise<unknown>) {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await work();
      onDone();
    } catch (failure) {
      setError(documentErrorKey(failure));
      setPending(false);
    }
  }
  return { pending, error, run };
}

export function DialogActions({
  onClose,
  label,
  disabled,
  pending,
  onPress,
}: {
  onClose: () => void;
  label: string;
  disabled: boolean;
  pending: boolean;
  onPress?: () => void;
}) {
  const t = useUiTranslations();
  return (
    <div className="flex justify-end gap-(--size-confirm-dialog-actions-gap)">
      <Button variant="secondary" size="record" onPress={onClose}>
        {t("common.actions.cancel")}
      </Button>
      <Button
        type={onPress ? "button" : "submit"}
        size="record"
        isDisabled={disabled}
        isPending={pending}
        onPress={onPress}
      >
        {label}
      </Button>
    </div>
  );
}

export function NameDialog({
  title,
  initial = "",
  submitLabel,
  onSubmit,
  onClose,
}: {
  title: string;
  initial?: string;
  submitLabel: string;
  onSubmit: (name: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [name, setName] = useState(initial);
  const { pending, error, run } = useAction(onClose);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) void run(() => onSubmit(name.trim()));
  }
  return (
    <DialogFrame title={title} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <TextField
          label={t("modules.documents.name")}
          autoFocus
          maxLength={255}
          value={name}
          onChange={setName}
          onFocus={(event) => (event.target as HTMLInputElement).select()}
        />
        <ErrorText error={error} />
        <DialogActions
          onClose={onClose}
          label={submitLabel}
          disabled={name.trim() === ""}
          pending={pending}
        />
      </form>
    </DialogFrame>
  );
}

export function MoveDialog({
  port,
  items,
  onDone,
  onClose,
}: {
  port: DocumentsPort;
  items: readonly DocumentItem[];
  onDone: () => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [target, setTarget] = useState<BrowsedFolder | null>(null);
  const { pending, error, run } = useAction(onClose);
  const same = items.every((item) => item.parentId === target?.id);
  return (
    <DialogFrame
      title={t("modules.documents.moveTitle", { name: items[0]?.name ?? "", count: items.length })}
      onClose={onClose}
    >
      <DocumentBrowser
        port={port}
        teamOnly
        hiddenIds={new Set(items.map((item) => item.id))}
        onFolderChange={setTarget}
      />
      {target?.level === "view" ? (
        <p className="text-sm text-text-muted">{t("modules.documents.readOnlyFolder")}</p>
      ) : null}
      <ErrorText error={error} />
      <DialogActions
        onClose={onClose}
        label={t("modules.documents.moveHere")}
        disabled={target === null || target.level === "view" || same}
        pending={pending}
        onPress={() =>
          void run(async () => {
            try {
              for (const item of items) await port.move(item.id, (target as BrowsedFolder).id);
            } finally {
              onDone();
            }
          })
        }
      />
    </DialogFrame>
  );
}

const LEVELS: readonly DocumentLevel[] = ["view", "edit", "admin"];

export function ShareDialog({
  port,
  item,
  onClose,
}: {
  port: DocumentsPort;
  item: { id: string; name: string };
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [targets, setTargets] = useState<DocumentShareTargets | null>(null);
  const [owner, setOwner] = useState("");
  const [shares, setShares] = useState<
    readonly { type: "user" | "role"; id: string; name: string; level: DocumentLevel }[]
  >([]);
  const [loadError, setLoadError] = useState<MessageKey | null>(null);
  const { pending, error, run } = useAction(onClose);

  useEffect(() => {
    let live = true;
    Promise.all([port.listShares(item.id), port.listShareTargets()]).then(
      ([list, all]) => {
        if (!live) return;
        setOwner(list.owner);
        setShares(list.shares.map(({ subject, name, level }) => ({ ...subject, name, level })));
        setTargets(all);
      },
      (failure) => live && setLoadError(documentErrorKey(failure)),
    );
    return () => {
      live = false;
    };
  }, [port, item.id]);

  const roleName = (name: string) => t("modules.documents.roleName", { name: accessName(name, t) });
  const taken = new Set(shares.map((share) => `${share.type}:${share.id}`));
  const options = [
    ...(targets?.users ?? []).map((user) => ({ id: `user:${user.id}`, name: user.name })),
    ...(targets?.roles ?? []).map((role) => ({ id: `role:${role.id}`, name: roleName(role.name) })),
  ].filter((option) => !taken.has(option.id));

  function add(key: string) {
    const [type, id] = key.split(":") as ["user" | "role", string];
    const list = type === "user" ? targets?.users : targets?.roles;
    const found = list?.find((entry) => entry.id === id);
    if (found) setShares([...shares, { type, id, name: found.name, level: "view" }]);
  }

  return (
    <DialogFrame title={t("modules.documents.shareTitle", { name: item.name })} onClose={onClose}>
      {targets === null && !loadError ? <Spinner /> : null}
      <ErrorText error={loadError} />
      {targets ? (
        <>
          <SearchableSelect
            label={t("modules.documents.addPerson")}
            hideLabel
            valueText={t("modules.documents.addPerson")}
            options={options}
            optionKey={(option) => option.id}
            optionText={(option) => option.name}
            selectedKey={null}
            onSelect={(option) => add(option.id)}
            searchLabel={t("modules.documents.searchPeople")}
            searchPlaceholder={t("modules.documents.searchPeople")}
            panelTitle={t("modules.documents.addPerson")}
          >
            {(option) => (
              <SelectItem id={option.id} textValue={option.name}>
                {option.name}
              </SelectItem>
            )}
          </SearchableSelect>
          <ul
            aria-label={t("modules.documents.sharedWith")}
            className="max-h-64 divide-y divide-border overflow-auto"
          >
            <li className="flex items-center justify-between py-2 text-sm">
              <span>{owner}</span>
              <span className="text-text-muted">{t("modules.documents.owner")}</span>
            </li>
            {shares.map((share) => {
              const name = share.type === "role" ? roleName(share.name) : share.name;
              return (
                <li key={`${share.type}:${share.id}`} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
                  <div className="w-44">
                    <Select
                      label={t("modules.documents.accessOf", { name })}
                      hideLabel
                      items={LEVELS.map((id) => ({ id }))}
                      value={share.level}
                      onChange={(level) =>
                        setShares(
                          shares.map((row) =>
                            row === share ? { ...row, level: level as DocumentLevel } : row,
                          ),
                        )
                      }
                    >
                      {({ id }) => (
                        <SelectItem id={id}>{t(`modules.documents.levels.${id}`)}</SelectItem>
                      )}
                    </Select>
                  </div>
                  <button
                    type="button"
                    aria-label={t("modules.documents.removeAccess", { name })}
                    className="p-1 text-text-muted"
                    onClick={() => setShares(shares.filter((row) => row !== share))}
                  >
                    <Icons.close className="size-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      <ErrorText error={error} />
      <DialogActions
        onClose={onClose}
        label={t("common.actions.save")}
        disabled={targets === null}
        pending={pending}
        onPress={() =>
          void run(() =>
            port.setShares(
              item.id,
              shares.map(({ type, id, level }) => ({ type, id, level })),
            ),
          )
        }
      />
    </DialogFrame>
  );
}

const TEXT_PREVIEW_BYTES = 1_000_000;

type Loaded = { url: string } | { text: string; cut: boolean };

/**
 * Shows a file without letting it run: its bytes are fetched as data, and shown as an image, in
 * the browser's PDF viewer, or as plain text, always under a type chosen here.
 */
export function PreviewDialog({
  port,
  item,
  onDownload,
  onClose,
}: {
  port: DocumentsPort;
  item: DocumentItem;
  onDownload: () => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const preview = previewKind(item.name);
  const kind = preview?.kind;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);

  useEffect(() => {
    const target = previewKind(item.name);
    if (!target) return;
    let live = true;
    let url: string | null = null;
    port
      .readContent(item)
      .then(async (blob) => {
        if (target.kind === "text") {
          const cut = blob.size > TEXT_PREVIEW_BYTES;
          const bytes = new Uint8Array(await blob.slice(0, TEXT_PREVIEW_BYTES).arrayBuffer());
          if (live) setLoaded({ text: decodeTextFile(bytes, { cut }), cut });
          return;
        }
        if (!live) return;
        url = URL.createObjectURL(new Blob([blob], { type: target.mediaType }));
        setLoaded({ url });
      })
      .catch((failure) => live && setError(documentErrorKey(failure)));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [port, item]);

  return (
    <DialogFrame title={item.name} wide onClose={onClose}>
      <div className="flex min-h-64 flex-1 items-center justify-center overflow-auto bg-bg">
        {!preview ? (
          <p className="p-6 text-sm text-text-muted">{t("modules.documents.noPreview")}</p>
        ) : null}
        {preview && !loaded && !error ? <Spinner /> : null}
        <ErrorText error={error} />
        {loaded && "url" in loaded && kind === "image" ? (
          // biome-ignore lint/performance/noImgElement: a private file held in memory.
          <img src={loaded.url} alt={item.name} className="max-h-[65vh] max-w-full" />
        ) : null}
        {loaded && "url" in loaded && kind === "pdf" ? (
          <iframe src={loaded.url} title={item.name} className="h-[65vh] w-full border-0" />
        ) : null}
        {loaded && "text" in loaded ? (
          <pre className="h-[65vh] w-full overflow-auto whitespace-pre-wrap p-4 text-sm">
            {loaded.text}
            {loaded.cut ? `\n\n${t("modules.documents.previewCut")}` : ""}
          </pre>
        ) : null}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="record" onPress={onDownload}>
          {t("modules.documents.download")}
        </Button>
        <Button size="record" onPress={onClose}>
          {t("common.actions.close")}
        </Button>
      </div>
    </DialogFrame>
  );
}
