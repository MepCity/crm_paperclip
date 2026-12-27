"use client";

import {
  INVENTORY_TEMPLATE_MODULES,
  isDocumentModule,
  MERGE_MODULES,
  type TemplateBlock,
  type TemplateDefinition,
  type TemplateUse,
} from "@crm/core/inventory-templates/model";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { Choice } from "@/modules/email-templates/block-settings";
import { InventoryTemplateEditor } from "./editor";
import { DESIGNS, designOf, MERGE_DESIGNS, mergeDesignOf, mergeStartOf, startOf } from "./gallery";
import type { InventoryTemplatesPort } from "./port";

/** Module → gallery → editor, as for email templates. */
export function InventoryTemplateCreate({
  port,
  use = "document",
  folderId,
  onSaved,
  onClose,
}: {
  port: InventoryTemplatesPort;
  use?: TemplateUse;
  folderId: string | null;
  onSaved: () => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const titleId = useId();
  const [step, setStep] = useState<"module" | "gallery">("module");
  const [module, setModule] = useState(use === "merge" ? "Leads" : "Quotes");
  const [initial, setInitial] = useState<TemplateDefinition | null>(null);
  const mergeModules = useWithMadeModules(MERGE_MODULES);
  const start = (kind: "html" | "text") =>
    isDocumentModule(module) && use === "document" ? startOf(kind, module) : mergeStartOf(kind, t);
  const designs =
    use === "document" && isDocumentModule(module)
      ? DESIGNS.map((id) => ({ id, design: designOf(id, module, t) }))
      : MERGE_DESIGNS.map((id) => ({ id, design: mergeDesignOf(id, t) }));
  return (
    <TopAlignedModal
      isOpen
      isFullscreen={Boolean(initial) || step !== "module"}
      // The editor asks before unsaved work is lost, so Escape must not close it.
      onOpenChange={(open) => !open && !initial && onClose()}
      aria-labelledby={titleId}
      panelStyle={
        initial
          ? { width: "100vw", top: 0, height: "100dvh", overflow: "auto" }
          : step === "module"
            ? { width: "min(560px, 95vw)" }
            : {
                width: "100vw",
                top: "var(--size-topbar-height)",
                height: "calc(100dvh - var(--size-topbar-height))",
                overflow: "auto",
              }
      }
    >
      {initial ? (
        <InventoryTemplateEditor
          titleId={titleId}
          port={port}
          module={module}
          folderId={folderId}
          initial={initial}
          onSaved={onSaved}
          onClose={onClose}
        />
      ) : step === "module" ? (
        <div className="space-y-6 p-8">
          <h2 id={titleId} className="text-xl font-semibold">
            {t(use === "merge" ? "inventoryTemplates.merge.create" : "inventoryTemplates.create")}
          </h2>
          <Choice
            label={t("inventoryTemplates.gallery.module")}
            options={(use === "merge" ? mergeModules : INVENTORY_TEMPLATE_MODULES).map((id) => ({
              id,
              name: display.getModulePlural(id),
            }))}
            value={module}
            onChange={setModule}
          />
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onPress={onClose}>
              {t("modules.observedFlows.cancel")}
            </Button>
            <Button onPress={() => setStep("gallery")}>{t("modules.observedFlows.next")}</Button>
          </div>
        </div>
      ) : (
        <div className="min-h-full bg-surface">
          <header className="flex items-center gap-4 border-b border-border p-6">
            <Button
              variant="icon"
              aria-label={t("modules.observedFlows.back")}
              onPress={() => setStep("module")}
            >
              <Icons.chevronLeft className="size-5" />
            </Button>
            <h2 id={titleId} className="text-xl font-semibold">
              {t("inventoryTemplates.gallery.title")}
            </h2>
            <span>{display.getModulePlural(module)}</span>
            <Button
              variant="secondary"
              className="ml-auto"
              onPress={() => setInitial(start("html"))}
            >
              {t("inventoryTemplates.gallery.addHtml")}
            </Button>
            <Button variant="secondary" onPress={() => setInitial(start("text"))}>
              {t("inventoryTemplates.gallery.addText")}
            </Button>
          </header>
          <ul
            aria-label={t("inventoryTemplates.gallery.designs")}
            className="grid grid-cols-2 gap-8 p-10 lg:grid-cols-5"
          >
            {designs.map(({ id, design }) => {
              const name = t(`inventoryTemplates.gallery.${id}`);
              return (
                <li key={id} className="text-center">
                  <button
                    type="button"
                    aria-label={name}
                    onClick={() => setInitial(design)}
                    className="flex h-72 w-full items-start justify-center overflow-hidden rounded-lg border border-border bg-bg p-3 hover:border-primary focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <span
                      aria-hidden
                      data-paper
                      className="flex flex-col bg-white p-3 shadow-sm"
                      style={{
                        width: "100%",
                        aspectRatio: design.page.landscape ? "297 / 210" : "210 / 270",
                      }}
                    >
                      <Shapes blocks={design.header} />
                      <Shapes blocks={design.body} />
                      <span className="mt-auto">
                        <Shapes blocks={design.footer} />
                      </span>
                    </span>
                  </button>
                  <p className="mt-3 text-text-muted">{name}</p>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </TopAlignedModal>
  );
}

/** The shape of a design, without its words. */
function Shapes({ blocks }: { blocks: readonly TemplateBlock[] }) {
  return (
    <span className="flex flex-col gap-1.5">
      {blocks.map((block) => (
        <Shape key={block.id} block={block} />
      ))}
    </span>
  );
}

const SIDES = { left: "mr-auto", center: "mx-auto", right: "ml-auto" } as const;

function Shape({ block }: { block: TemplateBlock }) {
  const side = SIDES[block.align];
  switch (block.type) {
    case "columns":
      return (
        <span className="flex gap-2 p-0.5" style={{ background: block.background || undefined }}>
          {block.columns.map((column, at) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a column is its position.
            <span key={at} className="min-w-0 flex-1">
              <Shapes blocks={column} />
            </span>
          ))}
        </span>
      );
    case "logo":
    case "image":
      return <span className={`block h-4 w-8 rounded-sm bg-border ${side}`} />;
    case "line":
      return <span className="block h-px" style={{ background: block.color }} />;
    case "products":
      return (
        <span
          className={`block ${block.borders === "grid" ? "border border-border" : ""}`}
          aria-hidden
        >
          <span
            className="block h-2 border-b border-border"
            style={{ background: block.headBackground || undefined }}
          />
          {[1, 2, 3].map((row) => (
            <span
              key={row}
              className={`flex h-2 items-center gap-1 ${block.borders === "none" ? "" : "border-b border-border"} ${block.stripes && row === 2 ? "bg-surface-muted" : ""}`}
            >
              {block.columns.slice(0, 6).map(({ field }) => (
                <span key={field} className="h-0.5 flex-1 bg-border" />
              ))}
            </span>
          ))}
        </span>
      );
    case "totals":
      return (
        <span className={`flex w-2/5 flex-col gap-1 ${side}`}>
          {block.rows.map((row) => (
            <span
              key={row}
              className={`block bg-border ${row === "Grand_Total" ? "h-1" : "h-0.5"}`}
            />
          ))}
        </span>
      );
    case "signature":
      return <span className="mx-auto mt-3 block h-px w-3/4 bg-text-muted" />;
    default:
      return (
        <span
          className={`block bg-border ${block.type === "text" ? "h-1.5 w-3/4" : "h-1 w-1/2"} ${side}`}
        />
      );
  }
}
