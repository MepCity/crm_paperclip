"use client";

import {
  type ApiUsageNoticeSettings,
  MAX_API_NOTICE_THRESHOLDS,
  validApiNoticeThresholds,
} from "@crm/core/api-usage/notice-model";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import { DialogFrame, NO_ANSWER, Refusal } from "@/modules/functions/shared";
import { saveApiNotices } from "./api-notice-actions";

export function ApiNoticeDialog({
  orgSlug,
  settings,
  userId,
  users,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  settings: ApiUsageNoticeSettings;
  userId: string;
  users: readonly Named[];
  onClose: () => void;
  onSaved: (saved: ApiUsageNoticeSettings) => void;
}) {
  const t = useUiTranslations();
  const [enabled, setEnabled] = useState(settings.enabled);
  const [thresholds, setThresholds] = useState(
    settings.thresholds.map((value, id) => ({ id, value: String(value) })),
  );
  const nextId = useRef(thresholds.length);
  const [recipients, setRecipients] = useState(
    settings.recipients.filter((id) => users.some((user) => user.id === id)),
  );
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);
  const [failure, setFailure] = useState<Awaited<ReturnType<typeof saveApiNotices>> | null>(null);
  const values = thresholds.map(({ value }) => Number(value));
  const validThresholds = validApiNoticeThresholds(values);
  const validRecipients = !enabled || recipients.length > 0;

  return (
    <DialogFrame
      title={t("developer.api.notices")}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        className="space-y-4"
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          setAsked(true);
          if (busy || !validThresholds || !validRecipients) return;
          setBusy(true);
          const result = await saveApiNotices(orgSlug, {
            enabled,
            thresholds: values,
            recipients,
          }).catch(() => NO_ANSWER);
          setBusy(false);
          if (result.ok) onSaved(result.value);
          else setFailure(result);
        }}
      >
        <Switch
          label={t("developer.api.noticeEnabled")}
          isSelected={enabled}
          isDisabled={busy}
          onChange={(next) => {
            setEnabled(next);
            if (next && recipients.length === 0) setRecipients([userId]);
          }}
        />
        <fieldset className="space-y-2" disabled={busy}>
          <legend className="mb-2 text-sm font-semibold">
            {t("developer.api.noticeThresholds")}
          </legend>
          {thresholds.map(({ id, value }, index) => (
            <div key={id} className="flex items-end gap-2">
              <Labeled label={t("developer.api.noticeThreshold", { number: index + 1 })}>
                <input
                  type="number"
                  min={1}
                  max={100}
                  className={controlClass}
                  value={value}
                  aria-invalid={asked && !validThresholds}
                  onChange={(event) => {
                    const value = event.target.value;
                    setThresholds((current) =>
                      current.map((row) => (row.id === id ? { id, value } : row)),
                    );
                  }}
                />
              </Labeled>
              <Button
                variant="ghost"
                aria-label={t("developer.api.noticeRemoveThresholdOf", { number: index + 1 })}
                isDisabled={busy || thresholds.length === 1}
                onPress={() => setThresholds((current) => current.filter((row) => row.id !== id))}
              >
                {t("developer.api.noticeRemoveThreshold")}
              </Button>
            </div>
          ))}
          <Button
            variant="secondary"
            isDisabled={busy || thresholds.length >= MAX_API_NOTICE_THRESHOLDS}
            onPress={() => {
              const id = nextId.current++;
              setThresholds((current) => [...current, { id, value: "" }]);
            }}
          >
            {t("developer.api.noticeAddThreshold")}
          </Button>
          {asked && !validThresholds && (
            <p role="alert" className="text-sm text-danger">
              {t("developer.api.noticeInvalidThresholds")}
            </p>
          )}
        </fieldset>
        <fieldset className="space-y-2" disabled={busy}>
          <legend className="mb-2 text-sm font-semibold">
            {t("developer.api.noticeRecipients")}
          </legend>
          <p className="text-sm text-text-muted">{t("developer.api.noticeRecipientHint")}</p>
          <div className="max-h-44 space-y-2 overflow-auto p-1">
            {users.map(({ id, name }) => (
              <Checkbox
                key={id}
                label={name}
                isDisabled={busy}
                isSelected={recipients.includes(id)}
                onChange={(selected) =>
                  setRecipients((current) =>
                    selected ? [...current, id] : current.filter((one) => one !== id),
                  )
                }
              />
            ))}
          </div>
          {asked && !validRecipients && (
            <p role="alert" className="text-sm text-danger">
              {t("developer.api.noticeMissingRecipient")}
            </p>
          )}
        </fieldset>
        <Refusal
          result={failure}
          place={(path) =>
            path === "recipients" ? t("developer.api.noticeRecipients") : undefined
          }
        />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" isDisabled={busy} onPress={onClose}>
            {t("developer.common.cancel")}
          </Button>
          <Button type="submit" isPending={busy}>
            {t("developer.common.save")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}
