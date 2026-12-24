"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { installAppAction } from "@/components/shell/app-actions";
import { PageTitle } from "@/components/shell/page-title";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { english } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { moduleTabPath } from "@/lib/crm-paths";
import { hideProjectsTab } from "../teamspaces/actions";

const CARDS = [
  { id: "connect", icon: Icons.briefcase },
  { id: "track", icon: Icons.barChart },
  { id: "deliver", icon: Icons.checkSquare },
] as const;

/** What the entry Projects opens while they are not installed (ADR 0059). */
export function ProjectsIntro({ orgSlug, canStart }: { orgSlug: string; canStart: boolean }) {
  const t = useUiTranslations();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (work: () => Promise<ActionState>, next: string) =>
    startTransition(async () => {
      setError(null);
      const result = await work().catch(
        (): ActionState => ({ status: "error", message: t("common.error") }),
      );
      if (result.status === "error") return setError(result.message);
      router.push(next);
      router.refresh();
    });
  return (
    <div className="flex flex-col items-center gap-3 px-8 py-10 text-center">
      <PageTitle title={english.metadata.modules.Projects.plural} />
      <h2 className="text-xl font-semibold text-text">{t("projects.empty.heading")}</h2>
      <p className="max-w-md text-md text-text-muted">{t("projects.empty.text")}</p>
      <ul className="my-8 grid w-full max-w-4xl gap-10 sm:grid-cols-3">
        {CARDS.map(({ id, icon: Glyph }) => (
          <li key={id} className="flex flex-col items-center">
            <Glyph aria-hidden className="size-16 text-success" />
            <h3 className="mt-6 text-lg font-semibold text-text">
              {t(`projects.empty.${id}.heading`)}
            </h3>
            <p className="mt-2 text-md text-text-muted">{t(`projects.empty.${id}.text`)}</p>
          </li>
        ))}
      </ul>
      {canStart ? (
        <Button
          variant="primary"
          isDisabled={pending}
          onPress={() =>
            run(() => installAppAction(orgSlug, "projects"), moduleTabPath(orgSlug, "Projects"))
          }
        >
          {t("projects.empty.start")}
        </Button>
      ) : (
        <p className="text-md text-text-muted">{t("projects.intro.administrator")}</p>
      )}
      <Button
        variant="ghost"
        isDisabled={pending}
        onPress={() => run(() => hideProjectsTab(orgSlug), `/crm/${orgSlug}`)}
      >
        {t("projects.intro.hide")}
      </Button>
      {error && (
        <p role="alert" className="text-md text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
