"use client";

import type { PartOf } from "@crm/core/canvas/model";
import type { ReactNode } from "react";
import type { UiLanguage } from "@/i18n/resolve-language";
import { CANVAS_ICON_VIEWS } from "./icons";
import { cssOf } from "./style";
import { textIn } from "./text";

/** The label, icon and value of a field part, in the places the design gives them. */
export function CanvasField({
  part,
  label,
  language,
  empty,
  editing,
  children,
  extras,
  textSize,
}: {
  part: PartOf<"field">;
  label: string;
  language: UiLanguage;
  empty: boolean;
  /** An open editor keeps its own look. */
  editing?: boolean;
  children: ReactNode;
  extras?: ReactNode;
  /** A theme token for text sizes in an unchanged built-in design. */
  textSize?: string;
}) {
  const Icon = part.icon ? CANVAS_ICON_VIEWS[part.icon] : null;
  const caption = part.caption ? textIn(part.caption, language) : label;
  const icon = Icon ? <Icon aria-hidden className="canvas-field-icon" /> : null;
  return (
    <>
      {part.label === "none" ? (
        icon
      ) : (
        <div className="canvas-field-label" style={cssOf(part.labelStyle)}>
          {icon}
          {caption}
        </div>
      )}
      <div className="canvas-field-value">
        {part.label === "none" ? <span className="sr-only">{caption}: </span> : null}
        {editing ? (
          children
        ) : (
          <span
            className="canvas-value"
            data-ink={part.valueStyle?.color ? true : undefined}
            // An empty badge would be a coloured blot.
            style={
              empty
                ? undefined
                : textSize
                  ? { ...cssOf(part.valueStyle), fontSize: textSize }
                  : cssOf(part.valueStyle)
            }
          >
            {children}
          </span>
        )}
        {extras}
      </div>
    </>
  );
}

const TINTS = [
  ["#e0e7ff", "#3730a3"],
  ["#dcfce7", "#166534"],
  ["#fef3c7", "#92400e"],
  ["#fce7f3", "#9d174d"],
  ["#e0f2fe", "#075985"],
  ["#ede9fe", "#5b21b6"],
] as const;

/** Initials on a colour that stays the same for the same name. */
export function CanvasPortrait({
  name,
  size,
  round,
}: {
  name: string;
  size: number;
  round: boolean;
}) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = [words[0], words.length > 1 ? words.at(-1) : ""]
    .map((word) => Array.from(word ?? "")[0] ?? "")
    .join("");
  const sum = Array.from(name).reduce((total, letter) => total + (letter.codePointAt(0) ?? 0), 0);
  const [background, color] = TINTS[sum % TINTS.length] ?? TINTS[0];
  return (
    <span
      aria-hidden
      className="canvas-portrait"
      style={{
        width: `var(--canvas-portrait-size, ${size}px)`,
        height: `var(--canvas-portrait-size, ${size}px)`,
        fontSize: Math.max(9, Math.round(size * 0.38)),
        borderRadius: `var(--canvas-portrait-radius, ${round ? "50%" : `${Math.round(size * 0.18)}px`})`,
        background,
        color,
      }}
    >
      {initials}
    </span>
  );
}
