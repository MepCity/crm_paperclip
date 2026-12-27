"use client";

import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { useUiTranslations } from "@/i18n/client-provider";
import "@/components/parts.css";

/** A page of its own for a tool of a list: the way back, the title or name, the buttons, the content. */
export function EditorPage({
  label,
  heading,
  onBack,
  className,
  note,
  actions,
  children,
}: {
  /** Names the page; it is its title unless `heading` stands there. */
  label: string;
  heading?: ReactNode;
  onBack?: () => void;
  className?: string;
  /** Said about the page beside its title. */
  note?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  const labelId = useId();
  return (
    <section
      aria-labelledby={labelId}
      className={className ? `view-editor-page ${className}` : "view-editor-page"}
    >
      <header className="view-editor-header">
        {onBack ? (
          <Button
            variant="ghost"
            size="listIcon"
            aria-label={t("common.actions.back")}
            onPress={onBack}
          >
            <Icons.arrowLeft aria-hidden className="h-5 w-5" />
          </Button>
        ) : null}
        <h2 id={labelId} className={heading ? "sr-only" : "truncate text-xl font-semibold"}>
          {label}
        </h2>
        {heading}
        {note ? (
          <TooltipTrigger>
            <Button variant="ghost" size="listIcon" aria-label={note}>
              <Icons.info aria-hidden className="h-4 w-4" />
            </Button>
            <Tooltip>{note}</Tooltip>
          </TooltipTrigger>
        ) : null}
        {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
      </header>
      <div className="view-editor-body">{children}</div>
    </section>
  );
}

/** Says what went wrong with the page as a whole. */
export function EditorError({ children }: { children: ReactNode }) {
  return children ? (
    <div
      role="alert"
      className="rounded-md border border-danger/40 bg-danger/10 p-3 text-sm text-danger"
    >
      {children}
    </div>
  ) : null;
}
