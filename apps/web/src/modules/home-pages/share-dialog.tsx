"use client";

import type { AudienceChoices } from "@crm/core/audience/model";
import { HOME_LIMITS, type HomePageInput } from "@crm/core/home-pages/model";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { AudiencePicker } from "@/modules/audience/audience-picker";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";

/** Sentences of a refused save: those of the fields, else the general one. */
export const problemsOf = (result: Extract<ActionState, { status: "error" }>): string[] => {
  const sentences = Object.values(result.fieldErrors ?? {}).flat();
  return sentences.length ? [...new Set(sentences)] : [result.message];
};

/** Name, description and the people of a home page; its button stores the page. */
export function ShareDialog({
  page,
  choices,
  save,
  onSaved,
  onClose,
  extraAudience,
  maxName = HOME_LIMITS.name,
}: {
  page: HomePageInput;
  choices: AudienceChoices;
  save(page: HomePageInput): Promise<ActionState>;
  onSaved(): void | Promise<void>;
  onClose(): void;
  extraAudience?: { content: ReactNode; selected: boolean };
  maxName?: number;
}) {
  const t = useUiTranslations();
  const [name, setName] = useState(page.name);
  const [description, setDescription] = useState(page.description);
  const [subjects, setSubjects] = useState(page.subjects);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);

  async function submit() {
    if (!name.trim()) return setProblems([t("homePages.problem.name", { max: maxName })]);
    setBusy(true);
    setProblems([]);
    const result = await save({ ...page, name, description, subjects }).catch(
      (): ActionState => ({ status: "error", message: t("common.error") }),
    );
    if (result.status !== "error") return onSaved();
    setBusy(false);
    setProblems(problemsOf(result));
  }

  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="share-home-title"
      onOpenChange={(open) => !open && onClose()}
      panelStyle={{ width: "min(680px, 95vw)" }}
    >
      <form
        className="space-y-5 p-8 text-left"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h2 id="share-home-title" className="text-xl font-semibold text-text">
          {t("homePages.shareTitle")}
        </h2>
        {problems.length > 0 && (
          <ul role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
        <Labeled label={`${t("homePages.name")} *`}>
          <input
            className={controlClass}
            value={name}
            maxLength={maxName}
            onChange={(event) => setName(event.target.value)}
          />
        </Labeled>
        <Labeled label={t("homePages.description")}>
          <textarea
            className={`${controlClass} min-h-16 py-2`}
            value={description}
            maxLength={HOME_LIMITS.description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Labeled>
        {!extraAudience && (
          <p className="text-sm text-text-muted">
            {t("homePages.shareHint", { max: HOME_LIMITS.perRole })}
          </p>
        )}
        <AudiencePicker choices={choices} value={subjects} onChange={setSubjects} />
        {extraAudience?.content}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" isDisabled={busy} onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isDisabled={busy || (!subjects.length && !extraAudience?.selected)}>
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
