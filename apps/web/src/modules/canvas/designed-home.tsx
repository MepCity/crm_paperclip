"use client";

import type { EditorDefinition, PartOf } from "@crm/core/canvas/model";
import { HOME_ACTIVITIES, isHomeLink, type PersonalHome } from "@crm/core/home-pages/model";
import { useMemo } from "react";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { HomeCanvas } from "@/modules/home/home-canvas";
import { CanvasButton } from "./render/action";
import { fixedStore } from "./render/store";
import { textIn } from "./render/text";
import { CanvasSheet } from "./render/view";
import "./render/canvas.css";

export function HomeImage({ part }: { part: PartOf<"image"> }) {
  const language = useUiLanguage();
  if (!part.source || !isHomeLink(part.source)) return null;
  return (
    // biome-ignore lint/performance/noImgElement: the source is configured on the design.
    <img
      src={part.source}
      alt={part.alt ? textIn(part.alt, language) : ""}
      width={part.size}
      height={part.size}
      className={part.round ? "rounded-full" : undefined}
    />
  );
}

export function DesignedHome({
  orgSlug,
  definition,
  home,
  preview = false,
}: {
  orgSlug: string;
  definition: EditorDefinition;
  home?: PersonalHome;
  preview?: boolean;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const store = useMemo(() => fixedStore(definition), [definition]);
  const components =
    home?.current.components ??
    Object.values(definition.nodes).flatMap((part) =>
      part.type === "homeComponent" && !part.hidden ? [{ ...part.component, id: part.id }] : [],
    );
  return (
    <HomeCanvas
      orgSlug={orgSlug}
      components={components}
      activities={home?.activities ?? HOME_ACTIVITIES}
      page={home ? { id: home.current.id, lists: home.lists } : null}
      layout={(items, card) => {
        const byId = new Map(items.map((item) => [item.id, item]));
        return (
          <CanvasSheet
            store={store}
            language={language}
            className="canvas-designed-home"
            parts={{
              field: () => null,
              image: (part) => <HomeImage part={part} />,
              button: (part) => (
                <CanvasButton
                  part={part}
                  inert={preview}
                  action={{
                    id: part.id,
                    label: t("canvas.parts.button"),
                    href: part.href && isHomeLink(part.href) ? part.href : undefined,
                    isDisabled: !part.href,
                  }}
                />
              ),
              homeComponent: (part) => {
                const component = byId.get(part.id);
                return component ? card(component) : null;
              },
            }}
          />
        );
      }}
    />
  );
}
