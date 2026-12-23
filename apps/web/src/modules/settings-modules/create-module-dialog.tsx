"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";

const button = "rounded-md border border-border px-3 py-1 text-sm hover:bg-surface-muted";

/** First step: whom the module is for. Only modules of the whole organization can be made. */
export function CreateModuleDialog({ orgSlug, onClose }: { orgSlug: string; onClose: () => void }) {
  const t = useUiTranslations();
  const router = useRouter();
  const titleId = useId();
  const [kind, setKind] = useState<"organization" | null>(null);
  const text = (key: string) => t(`settings.createModule.${key}` as MessageKey);
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "36rem", maxWidth: "100vw" }}
      aria-labelledby={titleId}
    >
      <div className="flex flex-col gap-4 p-5">
        <h2 id={titleId} className="text-base font-semibold text-text">
          {text("title")}
        </h2>
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="sr-only">{text("kind")}</legend>
          <label className="flex cursor-pointer gap-2 rounded-md border border-border p-3 text-sm">
            <input
              type="radio"
              name="module-kind"
              checked={kind === "organization"}
              onChange={() => setKind("organization")}
            />
            <span>
              <span className="block font-semibold text-text">{text("organization")}</span>
              <span className="text-text-muted">{text("organizationHelp")}</span>
            </span>
          </label>
          <label className="flex gap-2 rounded-md border border-border p-3 text-sm opacity-60">
            <input type="radio" name="module-kind" disabled />
            <span>
              <span className="block font-semibold text-text">{text("team")}</span>
              <span className="block text-text-muted">{text("teamHelp")}</span>
              <span className="block text-text-muted">{text("teamUnavailable")}</span>
            </span>
          </label>
        </fieldset>
        <div className="flex justify-end gap-2">
          <button type="button" className={button} onClick={onClose}>
            {t("common.actions.cancel")}
          </button>
          <button
            type="button"
            disabled={!kind}
            onClick={() => router.push(`/crm/${orgSlug}/settings/modules/create?moduleType=custom`)}
            className="rounded-md bg-primary px-4 py-1 text-sm font-semibold text-primary-text disabled:opacity-60"
          >
            {text("next")}
          </button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
