"use client";

import type { FormEventHandler, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import "./form.css";

export interface RecordFormShellActionLabels {
  cancel: string;
  saveAndNew: string;
  save: string;
}

export interface RecordFormShellProps {
  title: string;
  variant?: "activity";
  layout?: "call" | "solutions";
  formAriaLabel: string;
  actionLabels: RecordFormShellActionLabels;
  titleAccessory?: ReactNode;
  /** Buttons of the organization, before Cancel. */
  extraActions?: ReactNode;
  /** Stands beside Cancel instead of the two save buttons. */
  actions?: ReactNode;
  onCancel?: () => void;
  onSaveAndNew?: () => void;
  onSave?: () => void;
  children: ReactNode;
  errorBanner?: ReactNode;
  disabled?: boolean;
  onSubmit?: FormEventHandler<HTMLFormElement>;
}

export function RecordFormShell({
  title,
  variant,
  layout,
  formAriaLabel,
  actionLabels,
  titleAccessory,
  extraActions,
  actions,
  onCancel,
  onSaveAndNew,
  onSave,
  children,
  errorBanner,
  disabled = false,
  onSubmit,
}: RecordFormShellProps) {
  return (
    <div
      className="record-form-shell"
      data-record-form-shell
      data-form-variant={variant}
      data-form-layout={layout}
    >
      <header className="record-form-strip" data-record-form-strip>
        <div className="record-form-strip__title-row">
          <h1 className="record-form-strip__title" data-record-form-title>
            {title}
          </h1>
          {titleAccessory}
        </div>
        <div className="record-form-strip__actions" data-record-form-actions>
          {extraActions}
          <Button
            type="button"
            variant="secondary"
            size="formAction"
            className="record-form-strip__action record-form-strip__action--cancel"
            isDisabled={disabled}
            onPress={onCancel}
          >
            {actionLabels.cancel}
          </Button>
          {actions ?? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="formAction"
                className="record-form-strip__action record-form-strip__action--save-new"
                isDisabled={disabled}
                onPress={onSaveAndNew}
              >
                {actionLabels.saveAndNew}
              </Button>
              <Button
                type="button"
                variant="primary"
                size="formAction"
                className="record-form-strip__action record-form-strip__action--save"
                isDisabled={disabled}
                onPress={onSave}
              >
                {actionLabels.save}
              </Button>
            </>
          )}
        </div>
      </header>
      {errorBanner}
      <div
        className={variant === "activity" ? "record-form-activity-body" : "record-form-card"}
        data-record-form-card
      >
        <form
          className="record-form-card__body"
          aria-label={formAriaLabel}
          noValidate
          onSubmit={onSubmit}
        >
          {children}
        </form>
      </div>
    </div>
  );
}
