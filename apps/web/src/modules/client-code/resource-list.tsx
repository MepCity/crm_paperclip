"use client";

import {
  CLIENT_CODE_LIMITS,
  type CodeVersion,
  type StaticResource,
} from "@crm/core/client-code/model";
import { formatDateTime } from "@crm/core/format";
import { searchKey } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import { formatSize } from "@/modules/documents/file-types";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER, panelClass, Refusal } from "@/modules/functions/shared";
import { deleteResource, loadResourceVersions, restoreResource } from "./resource-actions";
import { CodeTabs } from "./settings-shared";
import { sendUpload } from "./upload";

const contentPath = (orgSlug: string, id: string, version: number) =>
  `/crm/v2.2/client_code/resources/${id}?${new URLSearchParams({ org: orgSlug, version: String(version) })}`;

function ResourceDialog({
  orgSlug,
  existing,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  existing?: StaticResource;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useUiTranslations();
  const [name, setName] = useState(existing?.name ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const max = CLIENT_CODE_LIMITS.resourceBytes / 1024 ** 2;
  return (
    <DialogFrame
      title={t(existing ? "clientCode.resources.edit" : "clientCode.resources.create")}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          const answer = await sendUpload(
            orgSlug,
            `/crm/v2.2/client_code/resources${existing ? `?id=${existing.id}` : ""}`,
            { name, description, revision: existing?.revision },
            file,
          );
          setBusy(false);
          setResult(answer);
          if (answer.ok) onSaved();
        }}
      >
        <Refusal
          result={result}
          place={(path) =>
            path === "name" || path === "file" ? t(`clientCode.resources.${path}`) : undefined
          }
        />
        <Labeled label={`${t("clientCode.resources.name")} *`}>
          <input
            required
            className={controlClass}
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Labeled>
        <Labeled label={t("clientCode.resources.description")}>
          <textarea
            className={`${controlClass} h-auto py-2`}
            rows={2}
            maxLength={1000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Labeled>
        <div className="space-y-1">
          <Labeled
            label={
              existing ? t("clientCode.resources.newFile") : `${t("clientCode.resources.file")} *`
            }
          >
            <input
              type="file"
              accept=".js,text/javascript"
              required={!existing}
              className="text-md text-text"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </Labeled>
          <p className="text-sm text-text-muted">
            {t("clientCode.resources.fileHint", { max })}{" "}
            {existing && t("clientCode.resources.newFileHint")}
          </p>
        </div>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("functions.cancel")}
          </Button>
          <Button type="submit" isPending={busy} isDisabled={!name.trim() || (!existing && !file)}>
            {t("functions.save")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}

export function ResourceList({
  orgSlug,
  resources,
  users,
}: {
  orgSlug: string;
  resources: readonly StaticResource[];
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const locale = useLocale();
  const router = useRouter();
  const format = useFormat();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<StaticResource | "new" | null>(null);
  const [asked, setAsked] = useState<StaticResource | null>(null);
  const [opened, setOpened] = useState<{
    resource: StaticResource;
    versions: Result<CodeVersion[]>;
  } | null>(null);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const wanted = searchKey(query.trim());
  const shown = resources.filter(
    ({ name, description, fileName }) =>
      !wanted || [name, description, fileName].some((text) => searchKey(text).includes(wanted)),
  );
  const person = (id: string) =>
    users.find((user) => user.id === id)?.name ?? t("functions.unknown");
  return (
    <section aria-label={t("clientCode.resources.title")} className={panelClass}>
      <CodeTabs orgSlug={orgSlug} current="resources" />
      <h2 className="text-xl font-semibold text-text">{t("clientCode.resources.title")}</h2>
      <p className="text-md text-text-muted">{t("clientCode.resources.intro")}</p>
      <Refusal result={result} />
      <div className="flex flex-wrap items-center gap-3">
        {resources.length > 0 && (
          <input
            type="search"
            aria-label={t("clientCode.resources.search")}
            placeholder={t("clientCode.resources.search")}
            className={controlClass}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        <div className="grow" />
        <Button onPress={() => setEditing("new")}>{t("clientCode.resources.create")}</Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("clientCode.resources.name")}</TableHead>
            <TableHead>{t("clientCode.resources.file")}</TableHead>
            <TableHead>{t("clientCode.resources.version")}</TableHead>
            <TableHead>{t("clientCode.resources.usedBy")}</TableHead>
            <TableHead>{t("functions.modifiedBy")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("functions.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          columnCount={6}
          emptyMessage={t(
            resources.length ? "clientCode.resources.noMatch" : "clientCode.resources.empty",
          )}
        >
          {shown.map((resource) => (
            <TableRow key={resource.id}>
              <TableCell>
                {resource.name}
                {resource.description && (
                  <span className="block max-w-md truncate text-sm text-text-muted">
                    {resource.description}
                  </span>
                )}
              </TableCell>
              <TableCell>
                <a
                  className="text-primary underline"
                  href={contentPath(orgSlug, resource.id, resource.version)}
                  aria-label={t("clientCode.resources.downloadOf", { name: resource.fileName })}
                >
                  {resource.fileName}
                </a>
                <span className="block text-sm text-text-muted">
                  {formatSize(resource.size, locale)}
                </span>
              </TableCell>
              <TableCell>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("clientCode.resources.versionsOf", { name: resource.name })}
                  onPress={async () =>
                    setOpened({
                      resource,
                      versions: await loadResourceVersions(orgSlug, resource.id).catch(
                        () => NO_ANSWER,
                      ),
                    })
                  }
                >
                  {resource.version}
                </Button>
              </TableCell>
              <TableCell>
                {resource.usedBy.join(", ") || t("clientCode.resources.unused")}
              </TableCell>
              <TableCell>
                {person(resource.updatedBy)}
                <span className="block text-sm text-text-muted">
                  {formatDateTime(resource.updatedAt, format)}
                </span>
              </TableCell>
              <TableCell>
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("clientCode.resources.editOf", { name: resource.name })}
                    onPress={() => setEditing(resource)}
                  >
                    {t("functions.edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("functions.deleteOf", { name: resource.name })}
                    onPress={() => setAsked(resource)}
                  >
                    {t("functions.delete")}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {editing && (
        <ResourceDialog
          orgSlug={orgSlug}
          existing={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setResult(null);
            router.refresh();
          }}
        />
      )}
      {opened && (
        <DialogFrame
          title={t("clientCode.resources.versionsOf", { name: opened.resource.name })}
          onClose={() => setOpened(null)}
        >
          <Refusal result={opened.versions} />
          <ul className="space-y-3">
            {opened.versions.ok &&
              opened.versions.value.map(({ version, savedAt, savedBy, restoredFrom }) => (
                <li key={version} className="flex flex-wrap items-center gap-3">
                  <span className="grow">
                    {t("functions.versionNow", { version })} ·{" "}
                    {t("functions.by", {
                      time: formatDateTime(savedAt, format),
                      name: person(savedBy),
                    })}
                    {restoredFrom !== null &&
                      ` · ${t("functions.restoredFrom", { version: restoredFrom })}`}
                  </span>
                  <a
                    className="text-primary underline"
                    href={contentPath(orgSlug, opened.resource.id, version)}
                  >
                    {t("clientCode.resources.download")}
                  </a>
                  {version !== opened.resource.version && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("functions.restoreOf", { version })}
                      onPress={async () => {
                        const { id, revision } = opened.resource;
                        setOpened(null);
                        const answer = await restoreResource(orgSlug, id, version, revision).catch(
                          () => NO_ANSWER,
                        );
                        setResult(answer);
                        if (answer.ok) router.refresh();
                      }}
                    >
                      {t("functions.restore")}
                    </Button>
                  )}
                </li>
              ))}
          </ul>
        </DialogFrame>
      )}
      <ConfirmDialog
        tone="danger"
        title={t("clientCode.resources.deleteTitle")}
        message={t("clientCode.resources.deleteText", { name: asked?.name ?? "" })}
        confirmLabel={t("functions.delete")}
        cancelLabel={t("functions.cancel")}
        isOpen={asked !== null}
        onOpenChange={(open) => {
          if (!open) setAsked(null);
        }}
        onConfirm={async () => {
          if (!asked) return;
          const answer = await deleteResource(orgSlug, asked.id).catch(() => NO_ANSWER);
          setResult(answer);
          if (answer.ok) router.refresh();
        }}
      />
    </section>
  );
}
