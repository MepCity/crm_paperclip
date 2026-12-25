"use client";

import { formatNumber } from "@crm/core/format";
import { useEffect, useState } from "react";
import { CellValue } from "@/components/records/list/cell-value";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUserNames } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import { recordFormat } from "@/lib/records/record-format";
import type { ModuleScreenDefinition } from "@/modules/types";
import { readLabelRecords } from "./print-list-handoff";
import { PrintToolbar } from "./print-toolbar";
import { usePrintedList } from "./use-printed-list";

const DEFAULT_HEIGHT = 1.6;
const MAX_HEIGHT = 11;

/** Two labels in a row for the ticked records: the name, then the filled columns of the list. */
export function MailingLabelsScreen({
  orgSlug,
  viewId,
  definition,
}: {
  orgSlug: string;
  viewId?: string;
  definition: ModuleScreenDefinition;
}) {
  const t = useUiTranslations();
  const metadata = useMetadataDisplayAdapter();
  const orgFormat = useFormat();
  const ownerNames = useUserNames();
  const printed = usePrintedList(orgSlug, definition, viewId);
  const [ids, setIds] = useState<readonly string[] | null | undefined>(undefined);
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const [typed, setTyped] = useState<string | null>(null);

  useEffect(
    () => setIds(readLabelRecords(orgSlug, definition.apiName)),
    [orgSlug, definition.apiName],
  );

  if (!printed || ids === undefined) return <div className="print-page" aria-hidden="true" />;
  const { linkField } = definition.list;
  const records = printed.records.filter(({ id }) => !ids || ids.includes(id));
  const inches = Number((typed ?? "").trim().replace(",", "."));
  const fits = inches > 0 && inches <= MAX_HEIGHT;
  return (
    <div className="print-page" data-print-kind="labels">
      <title>{t("recordUi.list.printMailingLabels")}</title>
      <PrintToolbar
        title={t("records.labels.title")}
        moduleLabel={metadata.getModulePlural(definition.apiName, definition.pluralLabel)}
        onClose={() => window.close()}
      >
        <Button variant="ghost" onPress={() => setTyped(formatNumber(height, orgFormat))}>
          {t("records.labels.setHeight")}
        </Button>
      </PrintToolbar>
      <div className="print-page__labels">
        {records.map((record) => (
          <div
            key={record.id}
            className="print-page__mailing-label"
            style={{ minHeight: `${height}in` }}
            data-testid="mailing-label"
          >
            <strong>{String(record.fields[linkField] ?? "")}</strong>
            {printed.columns
              .filter(({ apiName }) => {
                const value = record.fields[apiName];
                return (
                  apiName !== linkField && value !== null && value !== undefined && value !== ""
                );
              })
              .map((field) => (
                <div key={field.apiName}>
                  <CellValue
                    field={field}
                    value={record.fields[field.apiName] ?? null}
                    ownerNames={ownerNames}
                    format={recordFormat(orgFormat, record.fields)}
                    orgSlug={orgSlug}
                  />
                </div>
              ))}
          </div>
        ))}
      </div>
      {typed === null ? null : (
        <TopAlignedModal
          isOpen
          isDismissable
          aria-labelledby="label-height-title"
          onOpenChange={(open) => {
            if (!open) setTyped(null);
          }}
        >
          <form
            className="space-y-5 p-6"
            onSubmit={(event) => {
              event.preventDefault();
              if (!fits) return;
              setHeight(inches);
              setTyped(null);
            }}
          >
            <h2 id="label-height-title" className="text-xl font-semibold text-text">
              {t("records.labels.setHeight")}
            </h2>
            <TextField
              label={t("records.labels.height")}
              inputMode="decimal"
              value={typed}
              onChange={setTyped}
            />
            <div className="flex justify-end gap-3">
              <Button variant="secondary" onPress={() => setTyped(null)}>
                {t("common.actions.cancel")}
              </Button>
              <Button type="submit" isDisabled={!fits}>
                {t("work.selectUser.done")}
              </Button>
            </div>
          </form>
        </TopAlignedModal>
      )}
    </div>
  );
}
