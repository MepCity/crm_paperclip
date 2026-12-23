"use client";

import type { BookingPreferences } from "@crm/core/records/booking";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { useClientRecordService, useOrgSlug } from "@/lib/api/client/provider";
import { ModuleFrame } from "./module-frame";

/** How services are booked; one set of answers, shown under the module each belongs to. */
export function BookingPreferencesScreen({
  orgSlug,
  module,
  initial,
}: {
  orgSlug: string;
  module: string;
  initial: BookingPreferences;
}) {
  const t = useUiTranslations();
  const service = useClientRecordService();
  const queries = useQueryClient();
  const slug = useOrgSlug();
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const box = (
    name: keyof BookingPreferences,
    label: string,
    description?: string,
    isDisabled = false,
  ) => (
    <Checkbox
      label={label}
      isSelected={value[name]}
      isDisabled={busy || isDisabled}
      description={description}
      onChange={(on) =>
        setValue((current) => ({
          ...current,
          [name]: on,
          ...(name === "allowOutsideAvailability" && !on
            ? { allowOutsideBusinessHours: false }
            : {}),
        }))
      }
    />
  );
  return (
    <ModuleFrame orgSlug={orgSlug} module={module} page="preferences">
      <form
        className="flex max-w-2xl flex-col gap-5"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setFailed(false);
          try {
            const saved = await service.saveBookingPreferences?.(value);
            if (saved) setValue(saved);
            await queries.invalidateQueries({ queryKey: ["booking-settings", slug] });
            toast({ variant: "success", title: t("commerce.booking.preferences.saved") });
          } catch {
            setFailed(true);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2 className="text-lg font-semibold">{t("commerce.booking.preferences.title")}</h2>
        {module === "Services__s" ? (
          box(
            "useJobSheet",
            t("commerce.booking.preferences.useJobSheet"),
            t("commerce.booking.preferences.useJobSheetHelp"),
          )
        ) : (
          <>
            {box(
              "requireCompletion",
              t("commerce.booking.preferences.requireCompletion"),
              t("commerce.booking.preferences.requireCompletionHelp"),
            )}
            {box(
              "allowOutsideAvailability",
              t("commerce.booking.preferences.allowOutsideAvailability"),
            )}
            <div className="pl-6">
              {box(
                "allowOutsideBusinessHours",
                t("commerce.booking.preferences.allowOutsideBusinessHours"),
                undefined,
                !value.allowOutsideAvailability,
              )}
            </div>
            {box(
              "shareRelatedRecord",
              t("commerce.booking.preferences.shareRelatedRecord"),
              t("commerce.booking.preferences.shareRelatedRecordHelp"),
            )}
          </>
        )}
        {failed ? (
          <p role="alert" className="text-sm text-danger">
            {t("commerce.booking.preferences.failed")}
          </p>
        ) : null}
        <div>
          <Button type="submit" size="record" isPending={busy}>
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </ModuleFrame>
  );
}
