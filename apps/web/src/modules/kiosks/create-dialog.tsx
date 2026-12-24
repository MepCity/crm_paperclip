"use client";

import { AUTOMATION_MODULES } from "@crm/core/automation/model";
import { API_NAME, apiNameOf, KIOSK_LIMITS } from "@crm/core/kiosks/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { createKiosk } from "./actions";
import { Problem } from "./controls";
import type { KioskModule, KioskResult } from "./types";

/** Name, API name, description and module of a new kiosk; the builder opens next. */
export function CreateDialog({
  orgSlug,
  initialModule,
  onClose,
}: {
  orgSlug: string;
  initialModule?: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(AUTOMATION_MODULES);
  const [name, setName] = useState("");
  /** Null while it follows the name. */
  const [typedApiName, setTypedApiName] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [module, setModule] = useState<KioskModule | "">(
    () => modules.find((id) => id === initialModule) ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<KioskResult<unknown> | null>(null);
  const apiName = typedApiName ?? apiNameOf(name);

  async function create() {
    setBusy(true);
    setResult(null);
    const answer = await createKiosk(orgSlug, {
      name,
      apiName,
      description,
      module: module || null,
    }).catch((): KioskResult<string> => ({ ok: false, message: t("common.error") }));
    if (answer.ok) return router.push(`/crm/${orgSlug}/settings/kiosk/${answer.value}`);
    setBusy(false);
    setResult(answer);
  }
  const places: Record<string, string> = {
    name: t("kiosks.name"),
    apiName: t("kiosks.apiName"),
    description: t("kiosks.description"),
    module: t("kiosks.module"),
  };
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="create-kiosk-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(640px, 95vw)" }}
    >
      <form
        className="space-y-5 p-8 text-left"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <h2 id="create-kiosk-title" className="text-xl font-semibold text-text">
          {t("kiosks.create")}
        </h2>
        <Problem result={result} where={(path) => places[path] ?? ""} />
        <Labeled label={`${t("kiosks.name")} *`}>
          <input
            required
            className={controlClass}
            maxLength={KIOSK_LIMITS.name}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Labeled>
        <div className="space-y-1">
          <Labeled label={`${t("kiosks.apiName")} *`}>
            <input
              required
              className={controlClass}
              maxLength={50}
              value={apiName}
              onChange={(event) => setTypedApiName(event.target.value)}
            />
          </Labeled>
          <p className="text-sm text-text-muted">{t("kiosks.apiNameHint")}</p>
        </div>
        <div className="space-y-1">
          <Choice
            label={t("kiosks.module")}
            value={module}
            options={[
              { id: "" as KioskModule, label: t("kiosks.noModule") },
              ...modules.map((id) => ({ id, label: display.getModulePlural(id) })),
            ]}
            onChange={setModule}
          />
          <p className="text-sm text-text-muted">{t("kiosks.moduleHint")}</p>
        </div>
        <Labeled label={t("kiosks.description")}>
          <textarea
            className={`${controlClass} h-auto py-2`}
            rows={3}
            maxLength={1000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Labeled>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isDisabled={busy || !name.trim() || !API_NAME.test(apiName)}>
            {t("automation.next")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
