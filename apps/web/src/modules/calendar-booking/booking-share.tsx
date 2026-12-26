"use client";

import { useState } from "react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { escapeHtml, sanitizePublicUrl } from "@/modules/webforms/embed-snippets";
import { fieldClass } from "./booking-ui";

const modes = ["button", "link", "inline"] as const;
type Mode = (typeof modes)[number];

export function bookingEmbedCode(
  url: string,
  name: string,
  mode: Mode,
  font: string,
  background: string,
  theme: string,
) {
  const safeName = escapeHtml(name);
  const colour = (value: string, fallback: string) =>
    /^#[\da-f]{6}$/i.test(value) ? value : fallback;
  const foreground = colour(font, "#182230");
  const fill = colour(background, "#ffffff");
  const colors = `color:${foreground};background-color:${fill};`;
  const urlText = sanitizePublicUrl(url);
  const params = new URLSearchParams({
    theme: theme === "dark" ? "dark" : "light",
    color: foreground.slice(1),
    background: fill.slice(1),
  });
  const safeUrl = escapeHtml(`${urlText}?${params}`);
  if (mode === "inline")
    return `<iframe src="${safeUrl}" title="${safeName}" width="100%" height="680" style="border:0;${colors}"></iframe>`;
  const button =
    mode === "button"
      ? "display:inline-block;padding:10px 16px;border-radius:6px;text-decoration:none;"
      : "";
  return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="${colors}${button}">${safeName}</a>`;
}

export function BookingShare({
  name,
  path,
  close,
}: {
  name: string;
  path: string;
  close: () => void;
}) {
  const t = useUiTranslations();
  const [mode, setMode] = useState<Mode>("button");
  const [label, setLabel] = useState(name);
  const [theme, setTheme] = useState("light");
  const [font, setFont] = useState("#182230");
  const [background, setBackground] = useState("#ffffff");
  const [message, setMessage] = useState("");
  const url = new URL(path, window.location.origin).href;
  const code = bookingEmbedCode(url, label, mode, font, background, theme);
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(t("settings.calendarBooking.copied"));
    } catch {
      setMessage(t("common.error"));
    }
  }
  return (
    <ModalOverlay
      isOpen
      isDismissable
      onOpenChange={(open) => {
        if (!open) close();
      }}
      className="fixed inset-0 z-50 grid place-items-center bg-overlay/50 p-4"
    >
      <Modal className="max-h-[90dvh] w-full max-w-xl overflow-auto rounded-lg bg-surface p-6 shadow-lg">
        <Dialog className="space-y-4 outline-none">
          <Heading slot="title" className="text-xl font-semibold">
            {t("settings.calendarBooking.embed")}
          </Heading>
          <div className="flex gap-2">
            {modes.map((choice) => (
              <Button
                key={choice}
                variant={mode === choice ? "primary" : "secondary"}
                aria-pressed={mode === choice}
                onPress={() => setMode(choice)}
              >
                {t(`settings.calendarBooking.${choice}`)}
              </Button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label>
              {t("settings.calendarBooking.bookerName")}
              <input
                className={fieldClass}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
            </label>
            <label>
              {t("settings.calendarBooking.theme")}
              <select
                className={fieldClass}
                value={theme}
                onChange={(event) => {
                  const next = event.target.value;
                  setTheme(next);
                  setFont(next === "dark" ? "#ffffff" : "#182230");
                  setBackground(next === "dark" ? "#182230" : "#ffffff");
                }}
              >
                <option value="light">{t("settings.calendarBooking.light")}</option>
                <option value="dark">{t("settings.calendarBooking.dark")}</option>
              </select>
            </label>
            <label>
              {t("settings.calendarBooking.fontColour")}
              <input
                className={fieldClass}
                type="color"
                value={font}
                onChange={(event) => setFont(event.target.value)}
              />
            </label>
            <label>
              {t("settings.calendarBooking.backgroundColour")}
              <input
                className={fieldClass}
                type="color"
                value={background}
                onChange={(event) => setBackground(event.target.value)}
              />
            </label>
          </div>
          <label>
            {t("settings.calendarBooking.code")}
            <textarea className={fieldClass} value={code} readOnly rows={4} />
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onPress={() => copy(url)}>
              {t("settings.calendarBooking.copyLink")}
            </Button>
            <Button variant="primary" onPress={() => copy(code)}>
              {t("settings.calendarBooking.copyCode")}
            </Button>
            <Button variant="secondary" onPress={close}>
              {t("common.actions.cancel")}
            </Button>
          </div>
          <p role="status">{message}</p>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
