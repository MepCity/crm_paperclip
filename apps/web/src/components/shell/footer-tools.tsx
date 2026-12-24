"use client";

import { useEffect } from "react";
import { Dialog, DialogTrigger, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { RadioGroup } from "@/components/ui/radio-group";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePreference } from "@/lib/preferences";

export const TEXT_SIZES = ["normal", "large", "larger"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const CONTRASTS = ["standard", "high"] as const;
export type Contrast = (typeof CONTRASTS)[number];

const pick = <T extends string>(values: readonly T[], value: string, fallback: T): T =>
  (values as readonly string[]).includes(value) ? (value as T) : fallback;

/** The user's own text size and contrast, kept with the user's other preferences. */
export function useAccessibilityChoices() {
  const [size, setSize] = usePreference("accessibility:text-size", "normal");
  const [contrast, setContrast] = usePreference("accessibility:contrast", "standard");
  return {
    textSize: pick(TEXT_SIZES, size, "normal"),
    contrast: pick(CONTRASTS, contrast, "standard"),
    setTextSize: (next: TextSize) => setSize(next),
    setContrast: (next: Contrast) => setContrast(next),
  };
}

/** Puts the choices on the page root, where the global style sheet reads them. */
export function AccessibilityApplier() {
  const { textSize, contrast } = useAccessibilityChoices();
  useEffect(() => {
    const root = document.documentElement;
    if (textSize === "normal") delete root.dataset.textSize;
    else root.dataset.textSize = textSize;
    if (contrast === "standard") delete root.dataset.contrast;
    else root.dataset.contrast = contrast;
  }, [textSize, contrast]);
  return null;
}

const overlayClass = "fixed inset-0 z-50 flex items-center justify-center bg-overlay/50 p-4";
const modalClass =
  "w-full max-w-md rounded-lg border border-border bg-surface p-6 shadow-lg outline-none";

function DialogFrame({
  title,
  testId,
  children,
}: {
  title: string;
  testId: string;
  children: React.ReactNode;
}) {
  const t = useUiTranslations();
  return (
    <ModalOverlay isDismissable className={overlayClass}>
      <Modal className={modalClass}>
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

export function AccessibilityButton() {
  const t = useUiTranslations();
  const { textSize, contrast, setTextSize, setContrast } = useAccessibilityChoices();
  return (
    <DialogTrigger>
      <Button variant="icon" size="compact" aria-label={t("shell.accessibility")}>
        <Icons.accessibility aria-hidden className="size-4" />
      </Button>
      <DialogFrame title={t("shell.accessibilityTitle")} testId="accessibility-dialog">
        <p className="mt-1 text-sm text-text-muted">{t("shell.accessibilityHint")}</p>
        <div className="mt-4 flex flex-col gap-4">
          <RadioGroup
            label={t("shell.textSize")}
            value={textSize}
            onChange={(value) => setTextSize(pick(TEXT_SIZES, value, "normal"))}
            options={[
              { value: "normal", label: t("shell.textSizeNormal") },
              { value: "large", label: t("shell.textSizeLarge") },
              { value: "larger", label: t("shell.textSizeLarger") },
            ]}
          />
          <RadioGroup
            label={t("shell.contrast")}
            value={contrast}
            onChange={(value) => setContrast(pick(CONTRASTS, value, "standard"))}
            options={[
              { value: "standard", label: t("shell.contrastStandard") },
              { value: "high", label: t("shell.contrastHigh") },
            ]}
          />
        </div>
      </DialogFrame>
    </DialogTrigger>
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
  return (
    <DialogTrigger>
      <Button variant="primary" size="compact" aria-label={t("shell.help")}>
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
