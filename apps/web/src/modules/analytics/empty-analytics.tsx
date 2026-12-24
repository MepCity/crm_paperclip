"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import { DashboardEditor, type EditorContext } from "./dashboard-editor";
import { dashboardPath } from "./paths";
import type { DashboardActions } from "./port";

/** Shown when there is no dashboard this person could open. */
export function EmptyAnalytics({
  orgSlug,
  editor,
  actions,
}: {
  orgSlug: string;
  editor: EditorContext | null;
  actions: DashboardActions;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  if (creating && editor)
    return (
      <DashboardEditor
        context={editor}
        actions={actions}
        onCancel={() => setCreating(false)}
        onSaved={({ id }) => router.push(dashboardPath(orgSlug, id))}
      />
    );
  return (
    <section
      aria-label={t("modules.analytics.analytics")}
      className="flex min-h-[60vh] flex-col items-center justify-center text-text-muted"
    >
      <Icons.barChart className="mb-5 size-16" aria-hidden />
      <h2>{t("dashboards.noMatches")}</h2>
      {editor && (
        <Button className="mt-5" onPress={() => setCreating(true)}>
          {t("modules.analytics.createDashboard")}
        </Button>
      )}
    </section>
  );
}
