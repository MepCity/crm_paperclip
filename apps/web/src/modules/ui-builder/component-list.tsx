"use client";

import type { ComponentRow } from "@crm/core/ui-components";
import {
  API_NAME,
  apiNameOf,
  componentStatus,
  UI_COMPONENT_LIMITS,
} from "@crm/core/ui-components/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import type { Failure } from "@/modules/functions/result";
import { createComponent, deleteComponent } from "./actions";
import { FAILED, Refusal } from "./refusal";

export function ComponentList({
  orgSlug,
  components,
  users,
}: {
  orgSlug: string;
  components: readonly ComponentRow[];
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<ComponentRow | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const base = `/crm/${orgSlug}/settings/ui-builder`;
  const dialog = creating ? (
    <CreateDialog orgSlug={orgSlug} onClose={() => setCreating(false)} />
  ) : null;
  if (!components.length)
    return (
      <section
        aria-label={t("uiBuilder.title")}
        className="flex flex-col items-center gap-4 rounded-lg border border-border bg-surface p-16 text-center shadow-xs"
      >
        <h2 className="text-xl font-semibold text-text">{t("uiBuilder.title")}</h2>
        <p className="max-w-2xl text-md text-text-muted">{t("uiBuilder.intro")}</p>
        <Button onPress={() => setCreating(true)}>{t("uiBuilder.create")}</Button>
        <Missing />
        {dialog}
      </section>
    );
  return (
    <section
      aria-label={t("uiBuilder.title")}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <div className="flex items-start gap-4">
        <div className="mr-auto max-w-3xl">
          <h2 className="text-xl font-semibold text-text">{t("uiBuilder.title")}</h2>
          <p className="text-md text-text-muted">{t("uiBuilder.intro")}</p>
        </div>
        <Button onPress={() => setCreating(true)}>{t("uiBuilder.create")}</Button>
      </div>
      <p role="status" className="text-sm text-text">
        {message}
      </p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("uiBuilder.name")}</TableHead>
            <TableHead>{t("uiBuilder.description")}</TableHead>
            <TableHead>{t("uiBuilder.usedIn")}</TableHead>
            <TableHead>{t("uiBuilder.modifiedBy")}</TableHead>
            <TableHead>{t("uiBuilder.status")}</TableHead>
            <TableHead>{t("uiBuilder.actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={6}>
          {components.map((component) => (
            <TableRow key={component.id}>
              <TableCell>
                <Link href={`${base}/${component.id}`}>{component.name}</Link>
                <span className="block text-sm text-text-muted">{component.apiName}</span>
              </TableCell>
              <TableCell>{component.description}</TableCell>
              <TableCell>
                {component.uses.length
                  ? component.uses.map(({ kind, title }, index) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: two places can have one title
                      <span key={index} className="block">
                        {t(`uiBuilder.use.${kind}`, { name: title })}
                      </span>
                    ))
                  : t("uiBuilder.nowhere")}
              </TableCell>
              <TableCell>
                {users.find(({ id }) => id === component.updatedBy)?.name ??
                  t("uiBuilder.formerMember")}
              </TableCell>
              <TableCell>
                {t(
                  `uiBuilder.statuses.${componentStatus({ draft: component.draft || null, published: component.published || null })}`,
                )}
                {component.version ? (
                  <span className="block text-sm text-text-muted">
                    {t("uiBuilder.versions.number", { number: component.version })}
                  </span>
                ) : null}
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-3">
                  <Link
                    href={`${base}/${component.id}`}
                    aria-label={t("uiBuilder.editNamed", { name: component.name })}
                  >
                    {t("common.actions.edit")}
                  </Link>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("uiBuilder.deleteNamed", { name: component.name })}
                    onPress={() => {
                      setFailure(null);
                      setDeleting(component);
                    }}
                  >
                    {t("common.actions.delete")}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Missing />
      {dialog}
      {deleting ? (
        <ConfirmDialog
          tone="danger"
          isOpen
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          title={t("uiBuilder.deleteTitle")}
          message={t("uiBuilder.deleteText", { name: deleting.name })}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          errorMessage={failure && (failure.message ?? t("common.error"))}
          onConfirm={async () => {
            setBusy(true);
            const result = await deleteComponent(orgSlug, deleting.id).catch(() => FAILED);
            setBusy(false);
            if (!result.ok) {
              setFailure(result);
              // The dialog closes unless this fails.
              throw new Error("refused");
            }
            setMessage(t("uiBuilder.deleted", { name: deleting.name }));
            setDeleting(null);
            router.refresh();
          }}
        />
      ) : null}
    </section>
  );
}

const MISSING = ["code", "events", "kiosks", "scripts", "portals"] as const;

/** Says plainly what a builder of this kind offers elsewhere and this one does not. */
function Missing() {
  const t = useUiTranslations();
  return (
    <details className="max-w-3xl text-left text-sm text-text-muted">
      <summary className="cursor-pointer font-semibold">{t("uiBuilder.missing.title")}</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {MISSING.map((id) => (
          <li key={id}>{t(`uiBuilder.missing.${id}`)}</li>
        ))}
      </ul>
    </details>
  );
}

/** Name, API name and description; the builder opens next. */
function CreateDialog({ orgSlug, onClose }: { orgSlug: string; onClose: () => void }) {
  const t = useUiTranslations();
  const router = useRouter();
  const [name, setName] = useState("");
  /** Null while it follows the name. */
  const [typedApiName, setTypedApiName] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const apiName = typedApiName ?? apiNameOf(name);
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="create-component-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(560px, 95vw)" }}
    >
      <form
        className="space-y-5 p-8 text-left"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setFailure(null);
          const result = await createComponent(orgSlug, { name, apiName, description }).catch(
            () => FAILED,
          );
          if (result.ok) return router.push(`/crm/${orgSlug}/settings/ui-builder/${result.value}`);
          setBusy(false);
          setFailure(result);
        }}
      >
        <h2 id="create-component-title" className="text-xl font-semibold text-text">
          {t("uiBuilder.create")}
        </h2>
        <Refusal failure={failure} />
        <Labeled label={`${t("uiBuilder.name")} *`}>
          <input
            required
            className={controlClass}
            maxLength={UI_COMPONENT_LIMITS.name}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Labeled>
        <div className="space-y-1">
          <Labeled label={`${t("uiBuilder.apiName")} *`}>
            <input
              required
              className={controlClass}
              maxLength={50}
              value={apiName}
              onChange={(event) => setTypedApiName(event.target.value)}
            />
          </Labeled>
          <p className="text-sm text-text-muted">{t("uiBuilder.apiNameHint")}</p>
        </div>
        <Labeled label={t("uiBuilder.description")}>
          <textarea
            className={`${controlClass} h-auto py-2`}
            rows={3}
            maxLength={UI_COMPONENT_LIMITS.description}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Labeled>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isDisabled={busy || !name.trim() || !API_NAME.test(apiName)}>
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
