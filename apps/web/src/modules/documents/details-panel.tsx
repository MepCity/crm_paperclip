"use client";

import { type Ref, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Spinner } from "@/components/ui/spinner";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { DocumentIcon } from "./document-icon";
import { documentErrorKey } from "./errors";
import { fileCategory } from "./file-types";
import { useDocumentName } from "./item-label";
import type { DocumentDetails, DocumentsPort, DocumentVersion } from "./port";

export function DetailsPanel({
  port,
  id,
  revision,
  formatTime,
  formatBytes,
  onNewVersion,
  onDownloadVersion,
  onRestored,
  closeRef,
  onClose,
}: {
  port: DocumentsPort;
  /** The selected item, or the open folder. */
  id: string;
  /** Changes when something was stored, so the panel reads again. */
  revision: number;
  formatTime: (iso: string) => string;
  formatBytes: (bytes: number) => string;
  onNewVersion: (item: DocumentDetails, file: File) => void;
  onDownloadVersion: (item: DocumentDetails, version: DocumentVersion) => void;
  onRestored: () => void;
  closeRef?: Ref<HTMLButtonElement>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const nameOf = useDocumentName();
  const [loaded, setLoaded] = useState<{
    details: DocumentDetails;
    versions: readonly DocumentVersion[];
  } | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` asks for a fresh read.
  useEffect(() => {
    let live = true;
    setError(null);
    port
      .getDetails(id)
      .then(async (details) => ({
        details,
        versions: details.kind === "file" && !details.attachment ? await port.listVersions(id) : [],
      }))
      .then(
        (next) => live && setLoaded(next),
        (failure) => {
          if (!live) return;
          setLoaded(null);
          setError(documentErrorKey(failure));
        },
      );
    return () => {
      live = false;
    };
  }, [port, id, revision]);

  async function restore(version: DocumentVersion) {
    setRestoring(version.id);
    try {
      await port.restoreVersion(id, version.id);
      onRestored();
    } catch (failure) {
      setError(documentErrorKey(failure));
    } finally {
      setRestoring(null);
    }
  }

  const details = loaded?.details.id === id ? loaded.details : null;
  const rows: [string, string][] = details
    ? [
        [
          t("modules.documents.type"),
          t(`modules.documents.categories.${fileCategory(details)}` as MessageKey),
        ],
        ...(details.path.length > 0
          ? ([[t("modules.documents.location"), details.path.map(nameOf).join(" / ")]] as [
              string,
              string,
            ][])
          : []),
        ...(details.size !== null
          ? ([[t("modules.documents.size"), formatBytes(details.size)]] as [string, string][])
          : []),
        ...(details.versionCount > 1
          ? ([[t("modules.documents.totalSize"), formatBytes(details.totalSize)]] as [
              string,
              string,
            ][])
          : []),
        [t("modules.documents.created"), `${formatTime(details.createdAt)}, ${details.uploadedBy}`],
        [
          t("modules.documents.lastModified"),
          `${formatTime(details.modifiedAt)}, ${details.modifiedBy}`,
        ],
        [t("modules.documents.yourAccess"), t(`modules.documents.levels.${details.level}`)],
      ]
    : [];

  return (
    <section
      data-document-details
      aria-label={t("modules.documents.details")}
      className="flex w-80 shrink-0 flex-col gap-4 overflow-auto border-l border-border p-4 text-sm"
    >
      <div className="flex items-start gap-2">
        {details ? <DocumentIcon item={details} className="size-5" /> : null}
        <h2 className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">
          {details ? nameOf(details) : t("modules.documents.details")}
        </h2>
        <button
          ref={closeRef}
          type="button"
          aria-label={t("common.actions.close")}
          onClick={onClose}
        >
          <Icons.close className="size-4 text-text-muted" />
        </button>
      </div>
      {!details && !error ? <Spinner className="size-5" /> : null}
      {error ? (
        <p role="alert" className="text-danger">
          {t(error)}
        </p>
      ) : null}
      <dl className="flex flex-col gap-2">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-text-muted">{label}</dt>
            <dd className="[overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      {details && loaded && loaded.versions.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">{t("modules.documents.versions")}</h3>
            {details.level !== "view" ? (
              <>
                <input
                  ref={input}
                  type="file"
                  hidden
                  data-testid="new-version-input"
                  accept={`.${details.name.split(".").pop() ?? ""}`}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) onNewVersion(details, file);
                    event.target.value = "";
                  }}
                />
                <Button variant="secondary" size="sm" onPress={() => input.current?.click()}>
                  {t("modules.documents.newVersion")}
                </Button>
              </>
            ) : null}
          </div>
          <ul aria-label={t("modules.documents.versions")} className="divide-y divide-border">
            {loaded.versions.map((version) => (
              <li key={version.id} className="flex flex-col gap-1 py-2">
                <span className="font-semibold">
                  {t("modules.documents.versionNumber", { number: version.sequence })}
                  {version.current ? ` · ${t("modules.documents.currentVersion")}` : ""}
                </span>
                <span className="text-text-muted">
                  {formatTime(version.createdAt)}, {version.createdBy} · {formatBytes(version.size)}
                </span>
                {version.restoredFrom !== null ? (
                  <span className="text-text-muted">
                    {t("modules.documents.restoredFrom", { number: version.restoredFrom })}
                  </span>
                ) : null}
                <span className="flex gap-3">
                  <button
                    type="button"
                    className="text-primary"
                    onClick={() => onDownloadVersion(details, version)}
                  >
                    {t("modules.documents.download")}
                  </button>
                  {details.level === "admin" && !version.current ? (
                    <button
                      type="button"
                      className="text-primary disabled:opacity-50"
                      disabled={restoring !== null}
                      onClick={() => void restore(version)}
                    >
                      {t("modules.documents.restore")}
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
