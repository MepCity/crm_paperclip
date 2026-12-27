"use client";

import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ModalOverlay as AriaModalOverlay,
  composeRenderProps,
  type ModalOverlayProps,
} from "react-aria-components";
import "@/components/parts.css";

interface DialogOverlayProps extends Omit<ModalOverlayProps, "children"> {
  /** The React Aria Modal panel. */
  children: ReactNode;
  placement?: "top" | "right" | "fullscreen";
  animateEntry?: boolean;
  backdropClassName?: string;
}

function DialogContent({ open, children }: { open: boolean; children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null);
  const lastOpenChildren = useRef(children);
  const wasOpen = useRef(open);
  const [opener] = useState(() => document.activeElement);

  useLayoutEffect(() => {
    if (open) lastOpenChildren.current = children;
  }, [children, open]);

  useEffect(() => {
    const reopened = open && !wasOpen.current;
    wasOpen.current = open;
    const active = document.activeElement;
    if (reopened && !content.current?.contains(active)) {
      content.current
        ?.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]')
        ?.focus({ preventScroll: true });
    }
    if (
      !open &&
      opener instanceof HTMLElement &&
      opener.isConnected &&
      (active === document.body || content.current?.contains(active))
    ) {
      opener.focus({ preventScroll: true });
    }
  }, [open, opener]);

  return (
    <div
      ref={content}
      className="crm-dialog-content"
      inert={!open}
      aria-hidden={!open || undefined}
    >
      {open ? children : lastOpenChildren.current}
    </div>
  );
}

export function DialogOverlay({
  children,
  className,
  placement = "top",
  animateEntry = true,
  backdropClassName = "bg-overlay/50",
  ...props
}: DialogOverlayProps) {
  return (
    <AriaModalOverlay
      {...props}
      className={composeRenderProps(
        className,
        (extra) => `crm-dialog-overlay fixed inset-0 z-50 ${extra ?? ""}`,
      )}
      data-dialog-placement={placement}
      data-static-entry={!animateEntry || undefined}
    >
      {({ state }) => (
        <>
          <div aria-hidden className={`crm-dialog-backdrop ${backdropClassName}`} />
          <DialogContent open={state.isOpen}>{children}</DialogContent>
        </>
      )}
    </AriaModalOverlay>
  );
}
