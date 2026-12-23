"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { useLaterModuleReason } from "@/components/ui/later-module";
import { Select, SelectItem } from "@/components/ui/select";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { type EmailTemplateContent, type EmailTemplatesPort, TEMPLATE_MODULES } from "./port";
import { TemplateEditor } from "./template-editor";

const categories = [
  "all",
  "basic",
  "celebration",
  "invitation",
  "followUp",
  "productPromotion",
  "notification",
] as const;
const layouts = [
  "blank",
  "singleColumn",
  "twoColumns",
  "twoColumnsImage1",
  "twoColumnsImage2",
  "threeColumns",
] as const;

/**
 * Module → gallery → editor (L05–L11). The editor has no columns or images yet, so only the blank
 * layout can be chosen.
 */
export function TemplateCreate({
  port,
  folderId = null,
  onSaved,
  onClose,
}: {
  port: EmailTemplatesPort;
  folderId?: string | null;
  onSaved: (template: EmailTemplateContent) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const laterReason = useLaterModuleReason();
  const display = useMetadataDisplayAdapter();
  const titleId = useId();
  const [step, setStep] = useState<"module" | "gallery" | "editor">("module");
  const [module, setModule] = useState<string>("Leads");
  const [category, setCategory] = useState<(typeof categories)[number]>("all");
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        // The editor asks before unsaved text is lost, so Escape must not close it.
        if (!open && step !== "editor") onClose();
      }}
      aria-labelledby={titleId}
      panelStyle={
        step === "module"
          ? { width: "min(560px, 95vw)" }
          : {
              width: "100vw",
              top: step === "gallery" ? "var(--size-topbar-height)" : 0,
              height: step === "gallery" ? "calc(100dvh - var(--size-topbar-height))" : "100dvh",
              overflow: "auto",
            }
      }
    >
      {step === "module" ? (
        <div className="p-8 space-y-6">
          <h2 id={titleId} className="text-xl font-semibold">
            {t("modules.observedFlows.createEmailTemplate")}
          </h2>
          <div className="flex items-center gap-5">
            <span>{t("modules.observedFlows.module")}</span>
            <div className="w-64">
              <Select
                label={t("modules.observedFlows.selectModule")}
                hideLabel
                items={TEMPLATE_MODULES.map((id) => ({ id }))}
                value={module}
                onChange={(key) => setModule(String(key))}
              >
                {(item) => <SelectItem id={item.id}>{display.getModulePlural(item.id)}</SelectItem>}
              </Select>
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onPress={onClose}>
              {t("modules.observedFlows.cancel")}
            </Button>
            <Button onPress={() => setStep("gallery")}>{t("modules.observedFlows.next")}</Button>
          </div>
        </div>
      ) : step === "gallery" ? (
        <div className="min-h-full bg-surface">
          <header className="flex items-center gap-6 border-b border-border p-6">
            <Button
              variant="icon"
              aria-label={t("modules.observedFlows.back")}
              onPress={() => setStep("module")}
            >
              <Icons.chevronLeft className="size-5" />
            </Button>
            <h2 id={titleId} className="text-xl font-semibold">
              {t("modules.observedFlows.templateGallery")}
            </h2>
            <span>{display.getModulePlural(module)}</span>
            <Button variant="secondary" className="ml-auto" onPress={() => setStep("editor")}>
              {t("modules.observedFlows.addHTMLPlainText")}
            </Button>
          </header>
          <div className="flex min-h-screen">
            <nav
              aria-label={t("modules.observedFlows.galleryCategories")}
              className="w-64 shrink-0 border-r border-border bg-bg p-8 space-y-2"
            >
              {categories.map((item) => (
                <Button
                  key={item}
                  variant="ghost"
                  className="w-full justify-start"
                  aria-pressed={item === category}
                  onPress={() => setCategory(item)}
                >
                  {t(`modules.observedFlows.galleryCategoriesLabels.${item}`)}
                </Button>
              ))}
            </nav>
            <div className="flex-1 p-10">
              <h3 className="mb-6 flex items-center gap-2 font-semibold">
                {t(
                  `modules.observedFlows.galleryCategoriesLabels.${category === "all" ? "basic" : category}`,
                )}{" "}
                {(category === "all" || category === "basic") && (
                  <span className="inline-flex min-w-6 items-center justify-center rounded bg-surface-muted px-2 py-0.5 text-sm font-normal text-text-muted">
                    6
                  </span>
                )}
              </h3>
              {(category === "all" || category === "basic") && (
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-8">
                  {layouts.map((layout, index) => (
                    <div key={layout} className="text-center">
                      {index === 0 ? (
                        <button
                          type="button"
                          aria-label={t("modules.observedFlows.galleryLayouts.blank")}
                          onClick={() => setStep("editor")}
                          className="h-64 w-full rounded-lg border border-border p-3 hover:border-primary"
                        />
                      ) : (
                        <div
                          aria-disabled="true"
                          data-later-module="M10"
                          title={laterReason}
                          aria-description={laterReason}
                          className="h-64 rounded-lg border border-border p-3 opacity-50"
                        >
                          <div aria-hidden className="h-full bg-surface-muted p-3">
                            <div className="h-24 bg-border" />
                            <div className="mt-5 space-y-2">
                              {[1, 2, 3, 4, 5].map((line) => (
                                <div key={line} className="h-1 bg-border" />
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                      <p className="mt-4 text-text-muted">
                        {t(`modules.observedFlows.galleryLayouts.${layout}`)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <TemplateEditor
          titleId={titleId}
          port={port}
          module={module}
          folderId={folderId}
          onSaved={onSaved}
          onClose={onClose}
        />
      )}
    </TopAlignedModal>
  );
}
