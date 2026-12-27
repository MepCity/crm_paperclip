"use client";

import type { ReactNode } from "react";
import { Dialog as AriaDialog, Modal as AriaModal, Heading } from "react-aria-components";
import { DialogOverlay } from "./dialog-overlay";

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  className?: string;
  testId?: string;
}

export function Modal({
  isOpen,
  onClose,
  title,
  children,
  className = "max-w-md",
  testId,
}: ModalProps) {
  return (
    <DialogOverlay
      isOpen={isOpen}
      onOpenChange={(open) => !open && onClose()}
      isDismissable
      backdropClassName="bg-overlay/50 backdrop-blur-xs"
    >
      <AriaModal
        data-testid={testId}
        className={`bg-card border border-border rounded-xl shadow-xl w-full p-6 outline-hidden ${className}`}
      >
        <AriaDialog className="outline-hidden">
          {title && (
            <Heading slot="title" className="text-lg font-semibold text-foreground mb-4">
              {title}
            </Heading>
          )}
          {children}
        </AriaDialog>
      </AriaModal>
    </DialogOverlay>
  );
}
