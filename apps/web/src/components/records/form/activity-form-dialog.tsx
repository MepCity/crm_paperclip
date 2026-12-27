"use client";

import type { FormEventHandler, ReactNode, Ref } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import "@/components/parts.css";

export function ActivityFormDialog({
  title,
  meeting,
  children,
  onSubmit,
  onClose,
  more,
  formRef,
  bodyRef,
  ready,
  saveDisabled = false,
  busy,
}: {
  title: string;
  meeting?: boolean;
  children: ReactNode;
  onSubmit: FormEventHandler<HTMLFormElement>;
  onClose: () => void;
  more?: () => void;
  formRef?: Ref<HTMLFormElement>;
  bodyRef?: Ref<HTMLDivElement>;
  ready: boolean;
  saveDisabled?: boolean;
  busy: boolean;
}) {
  const t = useUiTranslations();
  return (
    <ModalOverlay
      isOpen
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      isKeyboardDismissDisabled={busy}
      className="fixed inset-0 z-50 flex items-start justify-center bg-overlay/50 px-4"
    >
      <Modal className="flex h-(--size-meeting-window-height) max-h-dvh w-full max-w-(--size-meeting-window-width) flex-col rounded-lg bg-surface shadow-lg outline-none">
        <Dialog
          aria-label={title}
          data-meeting-information-dialog={meeting || undefined}
          className="activity-form-window flex h-full min-h-0 flex-col outline-none"
        >
          <Heading slot="title" className="activity-form-window__title">
            {title}
          </Heading>
          <form
            ref={formRef}
            className="flex min-h-0 flex-1 flex-col"
            data-form-variant="activity"
            noValidate
            onSubmit={onSubmit}
          >
            <div
              ref={bodyRef}
              className="activity-form-window__body min-h-0 flex-1 overflow-y-auto"
            >
              {children}
            </div>
            <footer className="activity-form-window__footer flex shrink-0 flex-wrap items-center justify-end gap-2">
              {more ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="activity-form-window__more mr-auto"
                  onPress={more}
                  isDisabled={!ready || busy}
                >
                  {t("records.bulk.moreDetails")}
                </Button>
              ) : null}
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onPress={onClose} isDisabled={busy}>
                  {t("common.actions.cancel")}
                </Button>
                <Button type="submit" isDisabled={!ready || saveDisabled || busy}>
                  {t("common.actions.save")}
                </Button>
              </div>
            </footer>
          </form>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
