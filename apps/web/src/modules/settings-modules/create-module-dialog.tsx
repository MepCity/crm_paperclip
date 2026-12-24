"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useAdminPermission } from "@/lib/access";

const button = "rounded-md border border-border px-3 py-1 text-sm hover:bg-surface-muted";

/** First step: whom the module is for, as far as the person may make one. */
export function CreateModuleDialog({ orgSlug, onClose }: { orgSlug: string; onClose: () => void }) {
  const t = useUiTranslations();
  const router = useRouter();
  const titleId = useId();
  const [kind, setKind] = useState<"organization" | "team" | null>(null);
  const organization = useAdminPermission("moduleCustomization");
  const team = useAdminPermission("createTeamModule");
  const kinds = [
    ...(organization ? (["organization"] as const) : []),
    ...(team ? (["team"] as const) : []),
  ];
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
          {kinds.map((one) => (
            <label
              key={one}
              className="flex cursor-pointer gap-2 rounded-md border border-border p-3 text-sm"
            >
              <input
                type="radio"
                name="module-kind"
                checked={kind === one}
                onChange={() => setKind(one)}
              />
              <span>
                <span className="block font-semibold text-text">{text(one)}</span>
                <span className="text-text-muted">{text(`${one}Help`)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="flex justify-end gap-2">
          <button type="button" className={button} onClick={onClose}>
            {t("common.actions.cancel")}
          </button>
          <button
            type="button"
            disabled={!kind}
            onClick={() =>
              router.push(
                `/crm/${orgSlug}/settings/modules/create?moduleType=${kind === "team" ? "team" : "custom"}`,
              )
            }
            className="rounded-md bg-primary px-4 py-1 text-sm font-semibold text-primary-text disabled:opacity-60"
          >
            {text("next")}
          </button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
