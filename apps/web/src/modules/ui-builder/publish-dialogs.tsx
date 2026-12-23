"use client";

import { formatDateTime } from "@crm/core/format";
import type { DraftInput } from "@crm/core/ui-components";
import {
  type ComponentDefinition,
  type ComponentProblem,
  type ComponentVersion,
  componentChanges,
  UI_COMPONENT_LIMITS,
  type UiComponent,
} from "@crm/core/ui-components/model";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { partLabel } from "@/modules/canvas/editor/labels";
import type { ModuleFacts } from "@/modules/canvas/module-facts";
import type { Failure } from "@/modules/functions/result";
import { loadComponentVersion, loadComponentVersions, publishComponent } from "./actions";
import { FAILED, Refusal } from "./refusal";
import type { Named } from "./types";

/** What publishing changes, what is still missing, and a note for the list of versions. */
export function PublishDialog({
  orgSlug,
  saved,
  input,
  problems,
  onProblem,
  onPublished,
  onClose,
}: {
  orgSlug: string;
  saved: UiComponent;
  input: DraftInput;
  problems: readonly ComponentProblem[];
  onProblem: (problem: ComponentProblem) => void;
  onPublished: (component: UiComponent) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const changes = componentChanges(saved.published, input.definition, (part) =>
    partLabel(part, {} as ModuleFacts, t, language),
  );
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="publish-component-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(620px, 95vw)" }}
    >
      <form
        className="space-y-4 p-6 text-left"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setFailure(null);
          const result = await publishComponent(
            ...([orgSlug, saved.id, saved.revision, input, note] as const),
          ).catch(() => FAILED);
          setBusy(false);
          if (result.ok) onPublished(result.value);
          else setFailure(result);
        }}
      >
        <h2 id="publish-component-title" className="text-xl font-semibold text-text">
          {t("uiBuilder.publish.title")}
        </h2>
        <Refusal failure={failure} />
        {problems.length ? (
          <section className="space-y-2">
            <h3 className="text-md font-semibold text-text">{t("uiBuilder.problems.title")}</h3>
            <ul className="list-disc space-y-1 pl-5 text-md text-text">
              {problems.map((problem, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: two parts can have one problem
                <li key={index}>
                  <button
                    type="button"
                    className="text-left text-primary underline"
                    onClick={() => onProblem(problem)}
                  >
                    {t(`uiBuilder.problems.${problem.code}`, { name: problem.name })}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <section className="space-y-2">
            <h3 className="text-md font-semibold text-text">{t("uiBuilder.publish.changes")}</h3>
            {changes.length ? (
              <ul className="max-h-64 list-disc space-y-1 overflow-y-auto pl-5 text-md text-text">
                {changes.map(({ what, how, name }, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: two parts can have one name
                  <li key={index}>
                    {what === "layout"
                      ? t("uiBuilder.publish.layout")
                      : `${t(`uiBuilder.publish.what.${what}`)}: ${name} — ${t(`uiBuilder.publish.how.${how}`)}`}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-md text-text-muted">{t("uiBuilder.publish.same")}</p>
            )}
            <Labeled label={t("uiBuilder.publish.note")}>
              <textarea
                className={`${controlClass} h-auto py-2`}
                rows={2}
                maxLength={UI_COMPONENT_LIMITS.note}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </Labeled>
          </section>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isDisabled={busy || problems.length > 0}>
            {t("uiBuilder.publish.do")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}

/** The versions that are kept. An old one comes back as a change that is not published yet. */
export function VersionsDialog({
  orgSlug,
  id,
  users,
  onChoose,
  onClose,
}: {
  orgSlug: string;
  id: string;
  users: readonly Named[];
  onChoose: (definition: ComponentDefinition) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [versions, setVersions] = useState<readonly ComponentVersion[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    loadComponentVersions(orgSlug, id)
      .catch(() => FAILED)
      .then((result) => {
        if (!live) return;
        if (result.ok) setVersions(result.value);
        else setFailure(result);
      });
    return () => {
      live = false;
    };
  }, [orgSlug, id]);
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="component-versions-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(620px, 95vw)" }}
    >
      <div className="space-y-4 p-6 text-left">
        <h2 id="component-versions-title" className="text-xl font-semibold text-text">
          {t("uiBuilder.versions.title")}
        </h2>
        <p className="text-sm text-text-muted">
          {t("uiBuilder.versions.hint", { count: UI_COMPONENT_LIMITS.versions })}
        </p>
        <Refusal failure={failure} />
        <ul className="max-h-96 divide-y divide-border overflow-y-auto">
          {versions?.map(({ version, note, publishedBy, publishedAt }, index) => (
            <li key={version} className="flex items-center gap-3 py-2 text-md text-text">
              <span className="min-w-0 flex-1">
                <strong className="font-semibold">
                  {t("uiBuilder.versions.number", { number: version })}
                </strong>
                <span className="block text-sm text-text-muted">
                  {formatDateTime(publishedAt, format)} ·{" "}
                  {users.find((user) => user.id === publishedBy)?.name ??
                    t("uiBuilder.formerMember")}
                </span>
                {note ? <span className="block whitespace-pre-wrap">{note}</span> : null}
              </span>
              {index === 0 ? (
                <span className="text-sm text-text-muted">{t("uiBuilder.versions.current")}</span>
              ) : null}
              <Button
                size="sm"
                variant="secondary"
                isDisabled={busy}
                aria-label={t("uiBuilder.versions.bringNamed", { number: version })}
                onPress={async () => {
                  setBusy(true);
                  const result = await loadComponentVersion(orgSlug, id, version).catch(
                    () => FAILED,
                  );
                  setBusy(false);
                  if (result.ok) onChoose(result.value);
                  else setFailure(result);
                }}
              >
                {t("uiBuilder.versions.bring")}
              </Button>
            </li>
          ))}
        </ul>
        <div className="flex justify-end">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.close")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
