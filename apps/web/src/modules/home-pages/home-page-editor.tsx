"use client";

import type { AudienceChoices } from "@crm/core/audience/model";
import { HOME_LIMITS, type HomePage, type HomePageInput } from "@crm/core/home-pages/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { ApiProvider } from "@/lib/api/client/provider";
import { controlClass } from "@/modules/automation-rules/controls";
import { HomeBuilder } from "@/modules/home/home-builder";
import { homePageName } from "@/modules/home/home-text";
import { saveHomePage } from "./actions";
import { problemsOf, ShareDialog } from "./share-dialog";

/** Builds a home page, or changes `page`. The ready-made one of managers has only components. */
export function HomePageEditor({
  orgSlug,
  page,
  choices,
}: {
  orgSlug: string;
  page?: HomePage;
  choices: AudienceChoices;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const ready = page?.id === "manager";
  const [draft, setDraft] = useState<HomePageInput>(() => ({
    name: page?.name ?? t("homePages.untitled"),
    description: page?.description ?? "",
    components: page?.components ?? [],
    subjects: page?.subjects ?? [],
  }));
  const [sharing, setSharing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [changed] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  const list = `/crm/${orgSlug}/settings/home-customization`;
  const set = (patch: Partial<HomePageInput>) => setDraft((current) => ({ ...current, ...patch }));
  const save = (input: HomePageInput) =>
    saveHomePage(orgSlug, input, page && { id: page.id, revision: page.revision });

  async function leave() {
    await unsaved.settle();
    router.push(list);
    router.refresh();
  }
  async function saveReady() {
    setBusy(true);
    setProblems([]);
    const result = await save(draft).catch(
      (): ActionState => ({ status: "error", message: t("common.error") }),
    );
    if (result.status !== "error") return leave();
    setBusy(false);
    setProblems(problemsOf(result));
  }

  return (
    <section aria-label={t(page ? "homePages.edit" : "homePages.new")} className="space-y-4">
      <header className="flex flex-wrap items-start gap-3 rounded-lg border border-border bg-surface p-4">
        {ready ? (
          <h2 className="grow text-xl font-semibold">{homePageName(page, t)}</h2>
        ) : (
          <div className="flex w-96 grow flex-col gap-2">
            <input
              className={`${controlClass} max-w-md font-semibold`}
              aria-label={t("homePages.name")}
              value={draft.name}
              maxLength={HOME_LIMITS.name}
              onChange={(event) => set({ name: event.target.value })}
            />
            <input
              className={`${controlClass} max-w-md`}
              aria-label={t("homePages.description")}
              placeholder={t("homePages.enterDescription")}
              value={draft.description}
              maxLength={HOME_LIMITS.description}
              onChange={(event) => set({ description: event.target.value })}
            />
          </div>
        )}
        <Button variant="secondary" isDisabled={busy} onPress={() => router.push(list)}>
          {t("common.actions.cancel")}
        </Button>
        <Button isDisabled={busy} onPress={() => (ready ? void saveReady() : setSharing(true))}>
          {t(ready ? "common.actions.save" : "homePages.saveAndShare")}
        </Button>
        <p className="basis-full text-sm text-text-muted">{t("homePages.rightsHint")}</p>
      </header>
      {problems.length > 0 && (
        <ul role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <ApiProvider key={orgSlug} orgSlug={orgSlug}>
        <HomeBuilder
          orgSlug={orgSlug}
          components={draft.components}
          onChange={(components) => set({ components })}
        />
      </ApiProvider>
      {sharing && (
        <ShareDialog
          page={draft}
          choices={choices}
          save={save}
          onSaved={leave}
          onClose={() => setSharing(false)}
        />
      )}
      {unsaved.dialog}
    </section>
  );
}
