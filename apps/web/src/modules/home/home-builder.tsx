"use client";

import { HOME_LIMITS, type HomeComponent } from "@crm/core/home-pages/model";
import { useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import { ComponentForm } from "./component-form";
import { ComponentPalette, HOME_DRAG_TYPE, type NewHomeComponent } from "./component-palette";
import { HomeCanvas } from "./home-canvas";

/** The components of a page being built, next to everything that can be added. */
export function HomeBuilder({
  orgSlug,
  components,
  onChange,
}: {
  orgSlug: string;
  components: readonly HomeComponent[];
  onChange(components: HomeComponent[]): void;
}) {
  const t = useUiTranslations();
  const [form, setForm] = useState<HomeComponent | NewHomeComponent | null>(null);
  const isFull = components.length >= HOME_LIMITS.components;
  const place = (component: NewHomeComponent) =>
    onChange([...components, { ...component, id: crypto.randomUUID() }]);

  function add(component: NewHomeComponent) {
    if (isFull) return;
    // These two are nothing without their content.
    if (component.kind === "text" || component.kind === "links") setForm(component);
    else place(component);
  }

  return (
    <div className="flex items-start gap-4">
      <ComponentPalette orgSlug={orgSlug} isFull={isFull} onAdd={add} />
      <section
        aria-label={t("homePages.components")}
        className="min-h-96 min-w-0 flex-1 rounded-lg border border-dashed border-border p-4"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes(HOME_DRAG_TYPE)) event.preventDefault();
        }}
        onDrop={(event) => {
          const dropped = event.dataTransfer.getData(HOME_DRAG_TYPE);
          if (!dropped) return;
          event.preventDefault();
          add(JSON.parse(dropped) as NewHomeComponent);
        }}
      >
        {isFull && (
          <p role="status" className="pb-3 text-sm text-text-muted">
            {t("homePages.full", { max: HOME_LIMITS.components })}
          </p>
        )}
        {components.length ? (
          <HomeCanvas
            orgSlug={orgSlug}
            components={components}
            editing={{ onChange, onEdit: setForm }}
          />
        ) : (
          <div className="py-24 text-center">
            <p className="text-lg font-semibold">{t("homePages.emptyTitle")}</p>
            <p className="text-text-muted">{t("homePages.emptyText")}</p>
          </div>
        )}
      </section>
      {form && (
        <ComponentForm
          component={form}
          onClose={() => setForm(null)}
          onApply={(component) => {
            setForm(null);
            if ("id" in component)
              onChange(components.map((item) => (item.id === component.id ? component : item)));
            else place(component);
          }}
        />
      )}
    </div>
  );
}
