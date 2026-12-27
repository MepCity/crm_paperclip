"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { PageLinks } from "@/modules/automation-rules/list-parts";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER, Refusal } from "@/modules/functions/shared";
import { setClientCodeEnabled } from "./actions";

export const CODE_PAGES = { scripts: "client-script", resources: "static-resource" } as const;

export function CodeTabs({
  orgSlug,
  current,
}: {
  orgSlug: string;
  current: keyof typeof CODE_PAGES;
}) {
  const t = useUiTranslations();
  return (
    <PageLinks
      label={t("clientCode.tabs")}
      current={current}
      atCardEdge
      pages={(["scripts", "resources"] as const).map((id) => ({
        id,
        label: t(`clientCode.${id}.title`),
        href: `/crm/${orgSlug}/settings/${CODE_PAGES[id]}`,
      }))}
    />
  );
}

/** Tells administrators why nothing runs; the switch stands below the list. */
export function CodeOff({ enabled }: { enabled: boolean }) {
  const t = useUiTranslations();
  return enabled ? null : <Alert variant="warning">{t("clientCode.masterOff")}</Alert>;
}

/** Turns every script and widget of the organization off at once: the way out when one does harm. */
export function MasterSwitch({
  orgSlug,
  enabled,
  compact,
}: {
  orgSlug: string;
  enabled: boolean;
  compact?: boolean;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<null> | null>(null);
  return (
    <div
      data-settings-run-switch
      className={compact ? "space-y-1" : "space-y-3 border-t border-border pt-4"}
    >
      <Switch
        label={t("clientCode.master")}
        description={t("clientCode.masterHint")}
        isSelected={on}
        isDisabled={busy}
        onChange={async (next) => {
          setBusy(true);
          const answer = await setClientCodeEnabled(orgSlug, next).catch(() => NO_ANSWER);
          setBusy(false);
          setResult(answer);
          if (answer.ok) {
            setOn(next);
            router.refresh();
          }
        }}
      />
      <Refusal result={result} />
    </div>
  );
}
