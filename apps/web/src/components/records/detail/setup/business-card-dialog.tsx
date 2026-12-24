"use client";

import { BUSINESS_CARD_LIMIT, fitsBusinessCard } from "@crm/core/customization/field-types";
import type { ModuleApiName } from "@crm/core/records";
import { searchKey } from "@crm/core/text";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { TextField } from "@/components/ui/text-field";
import { toast } from "@/components/ui/toast";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModuleProjection } from "@/lib/api/client/hooks";
import { useOptionalClientRecordService } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { sendFieldCommand } from "@/modules/settings-modules/fields-api";

/** Chooses the fields of the business card, for everybody who uses the layout. */
export function BusinessCardDialog({
  orgSlug,
  module,
  current,
  onClose,
}: {
  orgSlug: string;
  module: ModuleApiName;
  /** Fields the card shows now, in order. */
  current: readonly string[];
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const queryClient = useQueryClient();
  const records = useOptionalClientRecordService();
  const projection = useModuleProjection(module);
  const stored = projection.data;
  const [draft, setDraft] = useState<{ shown: boolean; names: readonly string[] } | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const fields = stored
    ? adapter.adaptModule(stored).fields.filter((field) => fitsBusinessCard(field))
    : [];
  const offered = new Set(fields.map((field) => field.apiName));
  const before = {
    shown: stored?.businessCard?.shown ?? true,
    names: (stored?.businessCard ? stored.businessCardFields : current).filter((name) =>
      offered.has(name),
    ),
  };
  const { shown, names } = draft ?? before;
  const changed = shown !== before.shown || names.join() !== before.names.join();
  const wanted = searchKey(search.trim());
  const visible = fields.filter((field) => searchKey(field.label).includes(wanted));

  async function save() {
    if (!stored) return;
    setBusy(true);
    setProblem(null);
    const ids = new Map(stored.fields.map((field) => [field.apiName, field.id]));
    const result = await sendFieldCommand(orgSlug, module, "PATCH", "layouts", stored.revision, {
      type: "businessCard.save",
      card: {
        layoutId: stored.layoutId,
        shown,
        fields: names.flatMap((name) => ids.get(name) ?? []),
      },
    });
    if (result.ok || result.stale) {
      records?.invalidate?.(module);
      await queryClient.invalidateQueries({ queryKey: apiKeys.module(orgSlug, module) });
    }
    setBusy(false);
    if (result.ok) {
      toast({ variant: "success", title: t("recordTools.page.cardSaved") });
      onClose();
    } else
      setProblem(
        result.stale ? t("recordTools.page.cardStale") : result.message || t("common.error"),
      );
  }

  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      aria-labelledby="business-card-title"
      panelStyle={{ width: "min(560px, 95vw)" }}
    >
      <form
        className="space-y-4 p-6 text-left"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="flex items-center justify-between gap-4">
          <h2 id="business-card-title" className="text-xl font-semibold text-text">
            {t("recordTools.page.cardTitle")}
          </h2>
          <Switch
            isSelected={shown}
            isDisabled={!stored || busy}
            label={t("recordTools.page.cardShown")}
            onChange={(next) => setDraft({ shown: next, names })}
          />
        </div>
        <p className="text-md text-text-muted">
          {t("recordTools.page.cardLimit", { max: BUSINESS_CARD_LIMIT })}
        </p>
        {problem ? <Alert variant="danger">{problem}</Alert> : null}
        {projection.isError ? (
          <Alert variant="danger">{t("common.error")}</Alert>
        ) : !stored ? (
          <Spinner label={t("common.loading")} />
        ) : (
          <>
            <TextField
              label={t("recordTools.page.cardSearch")}
              hideLabel
              placeholder={t("recordTools.page.cardSearch")}
              value={search}
              onChange={setSearch}
            />
            <ul className="grid max-h-[45vh] gap-2 overflow-auto sm:grid-cols-2">
              {visible.map((field) => {
                const selected = names.includes(field.apiName);
                return (
                  <li key={field.apiName}>
                    <Checkbox
                      label={field.label}
                      isSelected={selected}
                      isDisabled={
                        busy || !shown || (!selected && names.length >= BUSINESS_CARD_LIMIT)
                      }
                      onChange={(next) =>
                        setDraft({
                          shown,
                          names: next
                            ? [...names, field.apiName]
                            : names.filter((name) => name !== field.apiName),
                        })
                      }
                    />
                  </li>
                );
              })}
            </ul>
            {visible.length ? null : (
              <p className="text-md text-text-muted">{t("recordTools.page.cardNoField")}</p>
            )}
          </>
        )}
        <p className="text-sm text-text-muted">{t("recordTools.page.cardNote")}</p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" isDisabled={busy} onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button
            type="submit"
            isDisabled={!changed || busy || (shown && names.length > BUSINESS_CARD_LIMIT)}
          >
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
