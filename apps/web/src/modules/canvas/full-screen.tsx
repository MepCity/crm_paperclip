"use client";

import { type ComponentProps, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./editor/editor.css";

/**
 * The designer takes the whole window. It lies directly in the body, above the reminders and the
 * bottom bar and below the dialogs it opens itself; the page behind it cannot be reached.
 */
export function FullScreen({ children, className = "", ...props }: ComponentProps<"div">) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(true), []);
  useEffect(() => {
    if (!open) return;
    const behind = [...document.body.children].filter(
      (element): element is HTMLElement =>
        element instanceof HTMLElement &&
        element !== ref.current &&
        !element.inert &&
        element.querySelector("header, main, nav") !== null,
    );
    for (const element of behind) element.inert = true;
    return () => {
      for (const element of behind) element.inert = false;
    };
  }, [open]);
  return open
    ? createPortal(
        <div {...props} ref={ref} className={`canvas-editor ${className}`}>
          {children}
        </div>,
        document.body,
      )
    : null;
}
