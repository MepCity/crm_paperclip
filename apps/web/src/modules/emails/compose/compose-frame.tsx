"use client";

import { Maximize2, Minimize2 } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Dialog, Modal } from "react-aria-components";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { DialogOverlay } from "@/components/ui/dialog-overlay";
import { Icons } from "@/components/ui/icon";
import { useUiTranslations } from "@/i18n/client-provider";
import "./mail-compose.css";

const phoneQuery = "(width < 40rem)";
const isPhone = () => window.matchMedia?.(phoneQuery)?.matches ?? false;
const subscribeToPhone = (change: () => void) => {
  const query = window.matchMedia?.(phoneQuery);
  query?.addEventListener("change", change);
  return () => query?.removeEventListener("change", change);
};
const desktop = () => false;

export function ComposeFrame({
  children,
  locked = false,
  loading = false,
  animateEntry = true,
  onClose,
}: {
  children: ReactNode;
  locked?: boolean;
  loading?: boolean;
  animateEntry?: boolean;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const panelId = useId();
  const phone = useSyncExternalStore(subscribeToPhone, isPhone, desktop);
  const [small, setSmall] = useState(false);
  const [minimised, setMinimised] = useState(false);
  const [restored, setRestored] = useState(false);
  const [opener] = useState(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );
  const panel = useRef<HTMLElement>(null);
  const restore = useRef<HTMLButtonElement>(null);
  const shrunk = small && !phone;
  const modal = !minimised && !shrunk;

  useEffect(() => {
    // The modal releases the rest of the page, including the utility bar, in its effect cleanup.
    if (minimised) restore.current?.focus({ preventScroll: true });
    else if (shrunk) panel.current?.focus({ preventScroll: true });
  }, [minimised, shrunk]);

  useLayoutEffect(
    () => () => {
      if (!(opener instanceof HTMLElement)) return;
      // The modal may still be removing its focus scope when the composer unmounts.
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && opener.isConnected) {
          opener.focus({ preventScroll: true });
        }
      });
    },
    [opener],
  );

  const closeLabel = t("common.actions.close");
  const resize = t(shrunk ? "modules.emails.composeEnlarge" : "modules.emails.composeShrink");
  const minimise = t("modules.emails.composeMinimise");
  const closeTab = t("modules.emails.composeCloseTab");
  const content = (
    <>
      <header className="mail-compose-head">
        <div className="mail-compose-title-tab">
          <h2 id={titleId} className="truncate">
            {t("modules.emails.composeTitle")}
          </h2>
          <Button
            variant="icon"
            size="compact"
            className="mail-compose-tab-close"
            aria-label={closeTab}
            isDisabled={locked}
            onPress={onClose}
          >
            <Icons.close className="size-4" aria-hidden />
          </Button>
        </div>
        <div className="mail-compose-window-actions">
          {!loading && (
            <>
              <Button
                variant="icon"
                size="compact"
                aria-label={minimise}
                onPress={() => setMinimised(true)}
              >
                <Icons.minus className="size-4" aria-hidden />
              </Button>
              {!phone && (
                <Button
                  variant="icon"
                  size="compact"
                  aria-label={resize}
                  onPress={() => {
                    setRestored(true);
                    setSmall(!small);
                  }}
                >
                  {shrunk ? (
                    <Maximize2 className="size-4" aria-hidden />
                  ) : (
                    <Minimize2 className="size-4" aria-hidden />
                  )}
                </Button>
              )}
            </>
          )}
          <Button
            variant="icon"
            size="compact"
            aria-label={closeLabel}
            isDisabled={locked}
            onPress={onClose}
          >
            <Icons.close className="size-4" aria-hidden />
          </Button>
        </div>
      </header>
      {children}
    </>
  );

  if (modal) {
    return (
      <DialogOverlay
        isOpen
        onOpenChange={(open) => !open && onClose()}
        placement="right"
        animateEntry={false}
      >
        <Modal
          className="mail-compose-panel"
          data-slide-in={((animateEntry || restored) && !phone) || undefined}
        >
          <Dialog
            id={panelId}
            aria-labelledby={titleId}
            className="mail-compose-dialog"
            render={(props) => <section {...props} role="dialog" aria-modal="true" />}
          >
            {content}
          </Dialog>
        </Modal>
      </DialogOverlay>
    );
  }
  const slot = document.getElementById("mail-compose-utility-slot");
  return (
    <>
      {createPortal(
        <section
          id={panelId}
          ref={panel}
          role="dialog"
          aria-labelledby={titleId}
          tabIndex={-1}
          hidden={minimised}
          className="mail-compose-panel mail-compose-small mail-compose-dialog"
          onKeyDown={(event) => {
            if (
              event.key === "Escape" &&
              !event.defaultPrevented &&
              event.target instanceof Node &&
              event.currentTarget.contains(event.target)
            ) {
              event.stopPropagation();
              event.preventDefault();
              onClose();
            }
          }}
        >
          {content}
        </section>,
        document.body,
      )}
      {minimised &&
        createPortal(
          <Button
            ref={restore}
            variant="ghost"
            size="compact"
            className={`mail-compose-restore ${slot ? "" : "mail-compose-restore-floating"}`}
            aria-controls={panelId}
            aria-expanded={false}
            onPress={() => {
              setRestored(true);
              setMinimised(false);
            }}
          >
            <Icons.envelope className="size-4" aria-hidden />
            {t("modules.emails.composeMail")}
            <span className="mail-compose-dot" aria-hidden />
          </Button>,
          slot ?? document.body,
        )}
    </>
  );
}
