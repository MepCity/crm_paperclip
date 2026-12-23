"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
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
    <nav aria-label={t("clientCode.tabs")} className="flex gap-6 border-b border-border text-md">
      {(["scripts", "resources"] as const).map((tab) => (
        <Link
          key={tab}
          href={`/crm/${orgSlug}/settings/${CODE_PAGES[tab]}`}
          aria-current={tab === current ? "page" : undefined}
          className={
            tab === current
              ? "border-b-2 border-primary pb-2 font-semibold text-text"
              : "pb-2 text-text-muted"
          }
        >
          {t(`clientCode.${tab}.title`)}
        </Link>
      ))}
    </nav>
  );
}

/** Turns every script and widget of the organization off at once. */
export function MasterSwitch({ orgSlug, enabled }: { orgSlug: string; enabled: boolean }) {
  const t = useUiTranslations();
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<null> | null>(null);
  return (
    <div className="space-y-3 rounded-md border border-border p-4">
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
      {!on && <Alert variant="warning">{t("clientCode.masterOff")}</Alert>}
    </div>
  );
}
