"use client";

import {
  type CanvasKind,
  hasCanvasLayout,
  LIST_STYLES,
  type ListStyle,
} from "@crm/core/canvas/model";
import { LayoutGrid, Rows3, Table } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice } from "@/modules/automation-rules/controls";
import { newDesignPath } from "./names";

export interface ModuleLayout {
  module: string;
  layoutId: string;
}
const ICONS = { custom: Rows3, tile: LayoutGrid, table: Table } as const;

/** Asks what the new design is for; the gallery opens next. */
export function CreateDialog({
  orgSlug,
  kind,
  layouts,
  onClose,
}: {
  orgSlug: string;
  kind: CanvasKind;
  layouts: readonly ModuleLayout[];
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const router = useRouter();
  const [module, setModule] = useState(layouts[0]?.module ?? "");
  const [style, setStyle] = useState<ListStyle>("custom");
  const layoutId = layouts.find((item) => item.module === module)?.layoutId ?? null;
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => !open && onClose()}
      aria-labelledby="canvas-create-title"
      panelStyle={{ width: "min(560px, 94vw)" }}
    >
      <form
        className="space-y-5 p-6"
        onSubmit={(event) => {
          event.preventDefault();
          router.push(
            newDesignPath(orgSlug, {
              kind,
              module,
              layoutId: hasCanvasLayout(kind) ? layoutId : null,
              listStyle: kind === "list" ? style : null,
            }),
          );
        }}
      >
        <h2 id="canvas-create-title" className="text-xl font-semibold text-text">
          {t(`canvas.create.${kind}`)}
        </h2>
        <Choice
          label={t("canvas.list.module")}
          value={module}
          options={layouts.map((item) => ({
            id: item.module,
            label: display.getModulePlural(item.module),
          }))}
          onChange={setModule}
        />
        {hasCanvasLayout(kind) ? (
          <Choice
            label={t("canvas.list.layout")}
            value={layoutId ?? ""}
            options={[{ id: layoutId ?? "", label: t("canvas.list.standardLayout") }]}
            onChange={() => {}}
          />
        ) : kind === "list" ? (
          <fieldset>
            <legend className="mb-2 text-sm text-text-muted">{t("canvas.create.type")}</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              {LIST_STYLES.map((id) => {
                const Icon = ICONS[id];
                return (
                  <label
                    key={id}
                    className="flex cursor-pointer flex-col items-start gap-2 rounded-lg border border-border p-3 text-md text-text has-checked:border-primary has-checked:bg-primary-subtle has-focus-visible:ring-2 has-focus-visible:ring-focus-ring"
                  >
                    <input
                      type="radio"
                      name="style"
                      className="sr-only"
                      checked={style === id}
                      onChange={() => setStyle(id)}
                    />
                    <Icon aria-hidden className="size-6 text-primary" />
                    <strong className="font-semibold">{t(`canvas.styles.${id}`)}</strong>
                    <span className="text-sm text-text-muted">
                      {t(`canvas.create.explain.${id}`)}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isDisabled={!module}>
            {t("canvas.create.next")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
