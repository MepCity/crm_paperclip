"use client";

import type { CanvasDefinition } from "@crm/core/canvas/model";
import { type CSSProperties, type ReactNode, useMemo, useState } from "react";
import { FormSection } from "@/components/records/form/form-section";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { CanvasPortrait } from "../render/pieces";
import { fixedStore } from "../render/store";
import { cssOf } from "../render/style";
import { CanvasSheet } from "../render/view";
import type { FormCanvasField, formPlacement } from "./placement";
import "./designed-form.css";

interface FieldState {
  /** The label stands above the control. */
  top: boolean;
  disabled: boolean;
  error: boolean;
}

export function DesignedForm({
  definition,
  placement,
  revealToken,
  field,
  fieldState,
  portrait,
}: {
  definition: CanvasDefinition;
  placement: ReturnType<typeof formPlacement>;
  revealToken?: object;
  field: (name: string, part?: FormCanvasField) => ReactNode;
  fieldState: (name: string) => FieldState;
  portrait: (image: "owner" | "record") => string;
}) {
  const language = useUiLanguage();
  const t = useUiTranslations();
  const store = useMemo(() => fixedStore(definition), [definition]);
  return (
    <>
      <CanvasSheet
        className="canvas-form"
        store={store}
        language={language}
        state={placement.state}
        shown={placement.shown}
        revealTabs={placement.reveal}
        expandSections={placement.expand}
        revealToken={revealToken}
        parts={{
          field: (part) => {
            const control = field(part.field, part);
            return control ? (
              <StyledFormField part={part} {...fieldState(part.field)}>
                {control}
              </StyledFormField>
            ) : null;
          },
          button: () => null,
          image: ({ image, size, round }) => (
            <CanvasPortrait name={portrait(image)} size={size} round={round} />
          ),
        }}
      />
      {placement.fallback.length > 0 ? (
        <FormSection title={t("canvas.form.outsideDesign")} layout="single">
          {placement.fallback.map((item) => field(item.apiName))}
        </FormSection>
      ) : null}
    </>
  );
}

function StyledFormField({
  children,
  part,
  top,
  disabled,
  error,
}: {
  children: ReactNode;
  part: FormCanvasField;
} & FieldState) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const { states } = part;
  const style = cssOf({
    ...part.valueStyle,
    ...states?.normal,
    ...(hover ? states?.hover : {}),
    ...(focus ? states?.focus : {}),
    ...(error ? states?.error : {}),
    ...(disabled ? states?.disabled : {}),
  });
  const label = cssOf(part.labelStyle);
  const variables = {
    "--canvas-input-background": style?.backgroundImage ?? style?.backgroundColor,
    "--canvas-input-color": style?.color,
    "--canvas-input-border": style?.border,
    "--canvas-label-color": label?.color,
    "--canvas-label-size": label?.fontSize ? `${label.fontSize}px` : undefined,
    "--canvas-label-weight": label?.fontWeight,
  } as CSSProperties;
  return (
    <div
      className="canvas-form-control"
      data-form-label={top ? "top" : part.label}
      data-input-fill={Boolean(style?.backgroundColor || style?.backgroundImage) || undefined}
      data-input-ink={Boolean(style?.color) || undefined}
      data-input-border={Boolean(style?.border) || undefined}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocusCapture={() => setFocus(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocus(false);
      }}
      style={variables}
    >
      <div style={style}>{children}</div>
    </div>
  );
}
