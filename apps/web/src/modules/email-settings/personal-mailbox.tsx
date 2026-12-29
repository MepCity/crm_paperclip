"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { type PersonalMailboxSettings, personalEmailSettingsPath } from "./port";

const mailboxApi = "/crm/v2.2/mail/mailboxes";
const results = {
  connected: "modules.emailSettings.googleConnected",
  invalid: "modules.emailSettings.googleInvalid",
  denied: "modules.emailSettings.googleDenied",
  unavailable: "modules.emailSettings.googleUnavailable",
  missing_send: "modules.emailSettings.googleMissingSend",
  missing_read: "modules.emailSettings.googleMissingRead",
  missing_both: "modules.emailSettings.googleMissingBoth",
  missing_refresh: "modules.emailSettings.googleMissingRefresh",
  failed: "modules.emailSettings.googleFailed",
} as const;

export function PersonalMailbox({
  orgSlug,
  settings,
}: {
  orgSlug: string;
  settings: PersonalMailboxSettings;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [connecting, setConnecting] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [failed, setFailed] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  const mailbox = disconnected ? null : settings.mailbox;
  const connected = mailbox?.status === "connected";

  async function connect() {
    setConnecting(true);
    setFailed(false);
    try {
      const result = (await apiFetch(orgSlug, `${mailboxApi}/google/connect`, {
        method: "POST",
        body: { receive: true },
      })) as { data?: { url?: string } };
      if (!result.data?.url) throw new Error();
      window.location.assign(result.data.url);
    } catch {
      setFailed(true);
      setConnecting(false);
    }
  }

  async function enableReceiving() {
    setEnabling(true);
    setFailed(false);
    try {
      await apiFetch(orgSlug, `${mailboxApi}/receiving`, { method: "POST" });
      setReceiving(true);
      router.refresh();
    } catch {
      setFailed(true);
    } finally {
      setEnabling(false);
    }
  }

  async function disconnect() {
    if (!mailbox) return;
    setFailed(false);
    try {
      await apiFetch(orgSlug, `${mailboxApi}/${encodeURIComponent(mailbox.id)}`, {
        method: "DELETE",
      });
      setDisconnected(true);
      setConfirm(false);
      router.replace(personalEmailSettingsPath(orgSlug));
      router.refresh();
    } catch {
      setFailed(true);
      throw new Error("Mailbox disconnection failed.");
    }
  }

  const action = connected ? (
    <Button
      variant="secondary"
      onPress={() => {
        setFailed(false);
        setConfirm(true);
      }}
    >
      {t("modules.emailSettings.googleDisconnect")}
    </Button>
  ) : (
    <Button variant="primary" isDisabled={!settings.available || connecting} onPress={connect}>
      {t(mailbox ? "modules.emailSettings.googleReconnect" : "modules.emailSettings.googleConnect")}
    </Button>
  );

  return (
    <div className="mx-auto max-w-xl text-center">
      <EmptyState
        title={mailbox?.address || t("modules.emailSettings.googleTitle")}
        description={t(
          connected
            ? "modules.emailSettings.googleConnectedState"
            : mailbox
              ? "modules.emailSettings.googleExpired"
              : "modules.emailSettings.googleDescription",
        )}
        action={
          <>
            {!mailbox && (
              <ul className="mb-5 list-disc space-y-2 pl-5 text-left text-sm">
                <li>{t("modules.emailSettings.googleAccess")}</li>
                <li>{t("modules.emailSettings.googleRecords")}</li>
                <li>{t("modules.emailSettings.googleSync")}</li>
              </ul>
            )}
            <p className="mb-4 text-sm text-text-muted">
              {t("modules.emailSettings.googleReceiveNotice")}
            </p>
            {connected && !mailbox.receiveEnabled && !receiving && (
              <Button
                variant="primary"
                isDisabled={!settings.available || enabling}
                onPress={enableReceiving}
              >
                {t("modules.emailSettings.googleEnableReceiving")}
              </Button>
            )}
            {action}
          </>
        }
      />
      {!settings.available && settings.result !== "unavailable" && (
        <p className="text-sm text-text-muted">{t("modules.emailSettings.googleUnavailable")}</p>
      )}
      {(settings.sending === "closed" || settings.sending === "test") && (
        <p className="mt-3 text-sm text-text-muted">
          {t(
            settings.sending === "closed"
              ? "serverErrors.messages.mailSendingClosed"
              : "modules.emailSettings.googleTrial",
          )}
        </p>
      )}
      {disconnected ? (
        <p role="status" className="mt-3 text-sm">
          {t("modules.emailSettings.googleDisconnected")}
        </p>
      ) : settings.result ? (
        <p role="status" className="mt-3 text-sm">
          {t(results[settings.result])}
        </p>
      ) : null}
      {failed && !confirm && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {t("modules.emailSettings.googleFailed")}
        </p>
      )}
      <ConfirmDialog
        isOpen={confirm}
        onOpenChange={setConfirm}
        title={t("modules.emailSettings.googleDisconnect")}
        message={t("modules.emailSettings.googleConfirmDisconnect")}
        confirmLabel={t("modules.emailSettings.googleDisconnect")}
        cancelLabel={t("common.actions.cancel")}
        errorMessage={failed ? t("modules.emailSettings.googleDisconnectFailed") : null}
        onConfirm={disconnect}
      />
    </div>
  );
}
