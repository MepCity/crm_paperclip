"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Select, SelectItem } from "@/components/ui/select";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useWithMadeModules } from "@/lib/made-modules-context";
import type { Block } from "./blocks";
import { GALLERY, type GalleryCategory, type GalleryLayout, layoutBlocks } from "./gallery-layouts";
import { LayoutThumbnail } from "./layout-thumbnail";
import { type EmailTemplateContent, type EmailTemplatesPort, TEMPLATE_MODULES } from "./port";
import { TemplateEditor } from "./template-editor";

const CATEGORIES = Object.keys(GALLERY) as GalleryCategory[];

/** Module → gallery → editor (L05–L11). A layout opens as blocks, "Add HTML" as one text. */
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
  const display = useMetadataDisplayAdapter();
  const titleId = useId();
  const modules = useWithMadeModules<string>(TEMPLATE_MODULES);
  const [step, setStep] = useState<"module" | "gallery" | "editor">("module");
  const [module, setModule] = useState<string>("Leads");
  const [category, setCategory] = useState<"all" | GalleryCategory>("all");
  const [layout, setLayout] = useState<readonly Block[]>([]);
  function open(blocks: readonly Block[]) {
    setLayout(blocks);
    setStep("editor");
  }
  return (
    <TopAlignedModal
      isOpen
      isFullscreen={step !== "module"}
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
                items={modules.map((id) => ({ id }))}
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
            <Button variant="secondary" className="ml-auto" onPress={() => open([])}>
              {t("modules.observedFlows.addHTMLPlainText")}
            </Button>
          </header>
          <div className="flex min-h-screen">
            <nav
              aria-label={t("modules.observedFlows.galleryCategories")}
              className="w-64 shrink-0 border-r border-border bg-bg p-8 space-y-2"
            >
              {(["all", ...CATEGORIES] as const).map((item) => (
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
              {CATEGORIES.filter((item) => category === "all" || category === item).map((item) => (
                <section key={item} className="mb-10">
                  <h3 className="mb-6 flex items-center gap-2 font-semibold">
                    {t(`modules.observedFlows.galleryCategoriesLabels.${item}`)}{" "}
                    <span className="inline-flex min-w-6 items-center justify-center rounded bg-surface-muted px-2 py-0.5 text-sm font-normal text-text-muted">
                      {GALLERY[item].length}
                    </span>
                  </h3>
                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-8">
                    {GALLERY[item].map((id: GalleryLayout) => {
                      const name = t(`modules.observedFlows.galleryLayouts.${id}`);
                      const blocks = layoutBlocks(id, module, t);
                      return (
                        <div key={id} className="text-center">
                          <button
                            type="button"
                            aria-label={name}
                            onClick={() => open(blocks)}
                            className="flex h-64 w-full flex-col overflow-hidden rounded-lg border border-border p-3 hover:border-primary focus-visible:outline-2 focus-visible:outline-primary"
                          >
                            {id === "blank" ? null : <LayoutThumbnail blocks={blocks} />}
                          </button>
                          <p className="mt-4 text-text-muted">{name}</p>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <TemplateEditor
          titleId={titleId}
          port={port}
          module={module}
          folderId={folderId}
          layout={layout}
          onSaved={onSaved}
          onClose={onClose}
        />
      )}
    </TopAlignedModal>
  );
}
