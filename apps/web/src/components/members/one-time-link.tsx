"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";

/** A link that is shown once: its address, a copy button and the warning that it does not return. */
export function OneTimeLink({ url, onClose }: { url: string; onClose: () => void }) {
  const t = useUiTranslations();
  const [copied, setCopied] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      <p className="break-all text-sm text-text">{url}</p>
      <Button
        variant="secondary"
        onPress={() => {
          void navigator.clipboard.writeText(url).then(() => setCopied(true));
        }}
      >
        {copied ? t("access.members.copied") : t("access.members.copyLink")}
      </Button>
      <p className="text-sm text-text-muted">{t("access.members.linkOnce")}</p>
      <Button variant="ghost" onPress={onClose}>
        {t("common.actions.close")}
      </Button>
    </div>
  );
}
