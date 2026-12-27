"use client";

import { type ReactNode, useContext, useState } from "react";
import {
  Dialog,
  DialogTrigger,
  Heading,
  Modal,
  ModalOverlay,
  OverlayTriggerStateContext,
} from "react-aria-components";
import { useDisplay } from "@/components/display/display-provider";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { useUiTranslations } from "@/i18n/client-provider";
import { renderShellPanel, usePanelOpening, usePanelReturnFocus } from "./panel-opening";

/** The switches the panel offers; the page has the rest. */
const PANEL_SWITCHES = [
  "formModes",
  "flash",
  "landmarks",
  "shortcuts",
  "voice",
  "readingFocus",
] as const;

const overlayClass = "fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4";
const modalClass =
  "max-h-full w-full max-w-md overflow-auto rounded-lg border border-border bg-surface p-6 shadow-lg outline-none";

function DialogFrame({
  title,
  testId,
  slide = false,
  children,
}: {
  title: string;
  testId: string;
  slide?: boolean;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  return (
    <ModalOverlay
      render={slide ? renderShellPanel : undefined}
      isDismissable
      className={slide ? "shell-accessibility-overlay" : overlayClass}
    >
      <Modal
        className={
          slide
            ? "shell-accessibility-panel overflow-auto border border-border bg-surface p-6 shadow-lg outline-none"
            : modalClass
        }
      >
        <Dialog className="outline-none" data-testid={testId}>
          {({ close }) => (
            <>
              <div className="flex items-center justify-between">
                <Heading slot="title" className="text-lg font-semibold text-text">
                  {title}
                </Heading>
                <Button
                  variant="icon"
                  size="compact"
                  aria-label={t("common.actions.close")}
                  onPress={close}
                >
                  <Icons.close aria-hidden className="size-4" />
                </Button>
              </div>
              {children}
            </>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

export function AccessibilityButton({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  const { settings, change } = useDisplay();
  const panelOpening = usePanelOpening();
  const [open, setOpen] = useState(false);
  const trigger = usePanelReturnFocus(open);
  return (
    <DialogTrigger
      isOpen={open}
      onOpenChange={(next) => {
        if (next) panelOpening();
        setOpen(next);
      }}
    >
      <Button ref={trigger} variant="icon" size="compact" aria-label={t("shell.accessibility")}>
        <Icons.accessibility aria-hidden className="size-4" />
      </Button>
      <DialogFrame title={t("display.panel.title")} testId="accessibility-dialog" slide>
        <div className="mt-4 flex flex-col gap-4">
          {PANEL_SWITCHES.map((key) =>
            // The voice assistant needs an outside service, which there is none of yet.
            key === "voice" ? (
              <div key={key} className="flex items-center gap-3">
                <Switch label={t("display.page.voice")} isDisabled isSelected={false} />
                <span className="text-sm text-text-muted">{t("display.page.notYet")}</span>
              </div>
            ) : key === "formModes" ? (
              <div key={key} className="flex items-center gap-1">
                <Switch
                  label={t("display.panel.formModes")}
                  isSelected={settings[key]}
                  onChange={(on) => change({ [key]: on })}
                />
                <TooltipTrigger>
                  <Button
                    variant="icon"
                    size="compact"
                    aria-label={t("display.page.formModesText")}
                  >
                    <Icons.info aria-hidden className="size-4" />
                  </Button>
                  <Tooltip className="max-w-xs">{t("display.page.formModesText")}</Tooltip>
                </TooltipTrigger>
              </div>
            ) : (
              <Switch
                key={key}
                label={t(`display.page.${key}`)}
                isSelected={settings[key]}
                onChange={(on) => change({ [key]: on })}
              />
            ),
          )}
          <PanelLink href={`/crm/${orgSlug}/settings/accessibility`}>
            {t("display.panel.more")}
          </PanelLink>
        </div>
      </DialogFrame>
    </DialogTrigger>
  );
}

/** A link that closes the window it stands in. */
function PanelLink({ href, children }: { href: string; children: ReactNode }) {
  const overlay = useContext(OverlayTriggerStateContext);
  return (
    <Link href={href} onPress={() => overlay?.close()} className="w-fit text-sm">
      {children}
    </Link>
  );
}

const KEYS = [
  ["Tab", "shell.helpKeyTab"],
  ["Enter", "shell.helpKeyEnter"],
  ["↑ ↓ ← →", "shell.helpKeyArrows"],
  ["Esc", "shell.helpKeyEscape"],
  ["C C", "commands.helpKey"],
] as const;

export function HelpButton() {
  const t = useUiTranslations();
  const panelOpening = usePanelOpening();
  return (
    <DialogTrigger onOpenChange={(open) => open && panelOpening()}>
      <Button
        variant="primary"
        size="compact"
        aria-label={t("shell.help")}
        className="shell-help-cell"
      >
        <Icons.help aria-hidden className="size-4" />
        <span className="hidden sm:inline">{t("shell.help")}</span>
      </Button>
      <DialogFrame title={t("shell.helpTitle")} testId="help-dialog">
        <h3 className="mt-4 text-sm font-semibold text-text">{t("shell.helpKeyboard")}</h3>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          {KEYS.map(([key, text]) => (
            <div key={key} className="contents">
              <dt>
                <kbd className="rounded border border-border bg-surface-hover px-1.5 py-0.5 font-mono text-xs">
                  {key}
                </kbd>
              </dt>
              <dd className="text-text">{t(text)}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-text-muted">{t("shell.helpAccessibility")}</p>
      </DialogFrame>
    </DialogTrigger>
  );
}
