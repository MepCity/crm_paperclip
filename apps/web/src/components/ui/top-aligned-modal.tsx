"use client";

import type { CSSProperties, ReactNode } from "react";
import {
  Dialog as AriaDialog,
  type DialogProps as AriaDialogProps,
  Modal,
  type ModalOverlayProps,
} from "react-aria-components";
import { DialogOverlay } from "./dialog-overlay";

export interface TopAlignedModalProps {
  isOpen: boolean;
  onOpenChange?: ModalOverlayProps["onOpenChange"];
  isDismissable?: boolean;
  isKeyboardDismissDisabled?: boolean;
  isFullscreen?: boolean;
  animateEntry?: boolean;
  panelClassName?: string;
  panelStyle?: CSSProperties;
  "aria-labelledby"?: string;
  children: ReactNode;
}

export function TopAlignedModal({
  isOpen,
  onOpenChange,
  isDismissable = false,
  isKeyboardDismissDisabled = false,
  isFullscreen = false,
  animateEntry,
  panelClassName,
  panelStyle,
  "aria-labelledby": ariaLabelledBy,
  children,
}: TopAlignedModalProps) {
  return (
    <DialogOverlay
      isOpen={isOpen}
      isDismissable={isDismissable}
      isKeyboardDismissDisabled={isKeyboardDismissDisabled}
      onOpenChange={onOpenChange}
      placement={isFullscreen ? "fullscreen" : "top"}
      animateEntry={animateEntry}
      className="top-aligned-modal-overlay outline-none"
    >
      <Modal
        className={`top-aligned-modal-panel outline-none ${panelClassName ?? ""}`}
        style={panelStyle}
      >
        <AriaDialog aria-labelledby={ariaLabelledBy} className="top-aligned-modal-dialog">
          {children}
        </AriaDialog>
      </Modal>
    </DialogOverlay>
  );
}

export type TopAlignedModalDialogProps = AriaDialogProps;
