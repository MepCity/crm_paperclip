"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";

export interface MailSendingSettings {
  mode: "closed" | "test" | "open";
  testAddress: string | null;
  revision: number;
  serverLimited: boolean;
}
export type MailSendingChange = { action: "sending"; revision: number } & (
  | { mode: "closed" | "open" }
  | { mode: "test"; testAddress: string }
);

const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Whether the organization sends email at all: to nobody, to one test address, or to everybody. */
export function MailSending({
  settings,
  onSave,
}: {
  settings: MailSendingSettings;
  /** Throws an `Error` whose message is for the reader. */
  onSave: (change: MailSendingChange) => Promise<void>;
}) {
  const t = useUiTranslations();
  const [mode, setMode] = useState(settings.mode);
  const [address, setAddress] = useState(settings.testAddress ?? "");
  const [isConfirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [addressError, setAddressError] = useState("");
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);
  // What is stored was read again, after a save or somebody else's change.
  useEffect(() => {
    setMode(settings.mode);
    setAddress(settings.testAddress ?? "");
  }, [settings]);
  const testAddress = address.trim();
  const isChanged =
    mode !== settings.mode || (mode === "test" && testAddress !== (settings.testAddress ?? ""));

  async function save() {
    setConfirming(false);
    setBusy(true);
    setMessage(null);
    const base = { action: "sending", revision: settings.revision } as const;
    try {
      await onSave(mode === "test" ? { ...base, mode, testAddress } : { ...base, mode });
      setMessage({ text: t("modules.emailSettings.sendingSaved"), isError: false });
    } catch (failure) {
      setMessage({
        text: failure instanceof Error ? failure.message : t("modules.definitionWrites.error"),
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="mail-sending-title" className="mt-5 max-w-5xl">
      <h2 id="mail-sending-title" className="text-lg font-semibold">
        {t("modules.emailSettings.sendingTitle")}
      </h2>
      <p className="mt-1 text-sm text-text-muted">
        {t("modules.emailSettings.sendingDescription")}
      </p>
      <form
        className="mt-3 space-y-3"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !isChanged) return;
          const isBad = mode === "test" && !ADDRESS.test(testAddress);
          setAddressError(isBad ? t("modules.emailSettings.sendingBadAddress") : "");
          if (isBad) return;
          if (mode === "open") setConfirming(true);
          else void save();
        }}
      >
        <RadioGroup
          label={t("modules.emailSettings.sendingTitle")}
          hideLabel
          value={mode}
          isDisabled={busy}
          onChange={(value) => {
            setMode(value as MailSendingSettings["mode"]);
            setAddressError("");
            setMessage(null);
          }}
          options={[
            {
              value: "closed",
              label: t("modules.emailSettings.sendingClosed"),
              description: t("modules.emailSettings.sendingClosedHelp"),
            },
            {
              value: "test",
              label: t("modules.emailSettings.sendingTest"),
              description: t("modules.emailSettings.sendingTestHelp"),
            },
            {
              value: "open",
              label: t("modules.emailSettings.sendingOpen"),
              description: t("modules.emailSettings.sendingOpenHelp"),
            },
          ]}
        />
        {mode === "test" && (
          <TextField
            label={t("modules.emailSettings.sendingTestAddress")}
            type="email"
            isRequired
            isDisabled={busy}
            maxLength={254}
            value={address}
            isInvalid={!!addressError}
            errorMessage={addressError}
            onChange={setAddress}
          />
        )}
        <p className="text-sm text-text-muted">{t("modules.emailSettings.sendingWaiting")}</p>
        {settings.serverLimited && (
          <p className="text-sm text-text-muted">{t("modules.emailSettings.sendingServerLimit")}</p>
        )}
        {message && (
          <p
            role={message.isError ? "alert" : "status"}
            className={`text-sm ${message.isError ? "text-danger" : ""}`}
          >
            {message.text}
          </p>
        )}
        <Button type="submit" size="settings" isDisabled={busy || !isChanged}>
          {t("modules.emailSettings.sendingSave")}
        </Button>
      </form>
      {isConfirming && (
        <ConfirmDialog
          isOpen
          title={t("modules.emailSettings.sendingConfirmTitle")}
          message={t("modules.emailSettings.sendingConfirmMessage")}
          confirmLabel={t("modules.emailSettings.sendingConfirm")}
          cancelLabel={t("common.actions.cancel")}
          onConfirm={() => void save()}
          onOpenChange={(isOpen) => {
            if (!isOpen) setConfirming(false);
          }}
        />
      )}
    </section>
  );
}
