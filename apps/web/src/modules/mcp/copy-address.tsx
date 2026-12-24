"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";

/** Copies the address of a server and says so. */
export function CopyAddress({ url, className }: { url: string; className?: string }) {
  const t = useUiTranslations();
  const [state, setState] = useState<"rest" | "copied" | "copyFailed">("rest");
  const Icon = state === "copied" ? Icons.success : Icons.link;
  return (
    <span className={`inline-flex items-center gap-2 ${className ?? ""}`}>
      <span role="status" className="text-sm text-text-muted">
        {state === "rest" ? "" : t(`mcp.${state}`)}
      </span>
      <Button
        variant="icon"
        aria-label={t("mcp.copyLink")}
        onPress={() => {
          // Browsers offer the clipboard only on https and on this computer.
          const written = navigator.clipboard?.writeText(url) ?? Promise.reject();
          written.then(
            () => setState("copied"),
            () => setState("copyFailed"),
          );
        }}
      >
        <Icon className="size-4" aria-hidden />
      </Button>
    </span>
  );
}
