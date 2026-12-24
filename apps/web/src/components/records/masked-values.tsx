"use client";

import { enteredField, isClosed, isMaskText } from "@crm/core/masking/model";
import type { FieldDefinition, FieldValue, RecordData } from "@crm/core/records";
import { createContext, type ReactNode, useCallback, useContext, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { toast } from "@/components/ui/toast";
import { useUiTranslations } from "@/i18n/client-provider";
import { apiFetch } from "@/lib/api/client/fetch";
import { useOptionalOrgSlug } from "@/lib/api/client/provider";

type Fields = Readonly<Record<string, FieldValue>>;
/** Rows of a page that are asked for together; the server allows no more. */
const AT_ONCE = 200;

/** Whether the reader sees a mask here and may see the value. */
export const isLiftable = (field: FieldDefinition, value: unknown): boolean =>
  field.masked?.open === true && isMaskText(value);

/** The real values of the records on a screen, asked for one by one; they go with the records. */
export function useLiftedMasks(module: string | undefined, records: readonly RecordData[]) {
  const orgSlug = useOptionalOrgSlug();
  const t = useUiTranslations();
  const [lifted, setLifted] = useState<{
    records: readonly RecordData[];
    values: ReadonlyMap<string, Fields>;
  }>();
  const [busy, setBusy] = useState(false);
  const values = lifted?.records === records ? lifted.values : undefined;
  const lift = useCallback(
    async (field: string): Promise<ReadonlyMap<string, Fields> | null> => {
      const ids = records
        .filter((record) => isMaskText(record.fields[field]))
        .map(({ id }) => id)
        .slice(0, AT_ONCE);
      if (!module || !orgSlug || !ids.length) return null;
      setBusy(true);
      try {
        const { data } = (await apiFetch(orgSlug, `/crm/v2.2/${module}/actions/unmask`, {
          method: "POST",
          body: { ids, fields: [field] },
        })) as { data: { id: string; fields: Fields }[] };
        const found = new Map(data.map(({ id, fields }) => [id, fields]));
        setLifted((before) => {
          const all = new Map(before?.records === records ? before.values : []);
          for (const [id, fields] of found) all.set(id, { ...all.get(id), ...fields });
          return { records, values: all };
        });
        return found;
      } catch {
        toast({ variant: "danger", title: t("recordUi.masking.failed") });
        return null;
      } finally {
        setBusy(false);
      }
    },
    [module, orgSlug, records, t],
  );
  const cover = useCallback(
    (field: string) =>
      setLifted(
        (before) =>
          before && {
            ...before,
            values: new Map(
              [...before.values].map(([id, { [field]: _, ...rest }]) => [id, rest] as const),
            ),
          },
      ),
    [],
  );
  return {
    busy,
    lift,
    cover,
    value: (record: Pick<RecordData, "id">, field: string): FieldValue | undefined =>
      values?.get(record.id)?.[field],
    isLifted: (field: string) =>
      [...(values?.values() ?? [])].some((fields) => Object.hasOwn(fields, field)),
  };
}

interface RecordMasks {
  busy: boolean;
  /** Undefined while the value is behind its mask. */
  value: (field: string) => FieldValue | undefined;
  lift: (field: string) => Promise<FieldValue | undefined>;
  cover: (field: string) => void;
}
const RecordMasksContext = createContext<RecordMasks | null>(null);
/** The masks of the record on the page; null where they cannot be lifted. */
export const useRecordMasks = () => useContext(RecordMasksContext);

export function RecordMasksProvider({
  module,
  record,
  children,
}: {
  module: string;
  record: RecordData | undefined;
  children: ReactNode;
}) {
  const [records, setRecords] = useState<readonly RecordData[]>(record ? [record] : []);
  // The list keeps its identity while the record does, so that what was shown stays shown.
  if (record && records[0] !== record) setRecords([record]);
  const { busy, lift, cover, value } = useLiftedMasks(module, records);
  return (
    <RecordMasksContext.Provider
      value={
        record
          ? {
              busy,
              cover,
              value: (field) => value(record, field),
              lift: async (field) => (await lift(field))?.get(record.id)?.[field],
            }
          : null
      }
    >
      {children}
    </RecordMasksContext.Provider>
  );
}

/** The eye after a value: shows it to somebody who may see it, and hides it again. */
export function MaskToggle({ field, value }: { field: FieldDefinition; value: FieldValue }) {
  const t = useUiTranslations();
  const masks = useRecordMasks();
  if (!masks || !isLiftable(field, value)) return null;
  const shown = masks.value(field.apiName) !== undefined;
  const Eye = shown ? Icons.eyeOff : Icons.eye;
  return (
    <Button
      variant="icon"
      size="compact"
      aria-label={t(`recordUi.masking.${shown ? "hide" : "show"}`, { label: field.label })}
      isDisabled={masks.busy}
      onPress={() => (shown ? masks.cover(field.apiName) : void masks.lift(field.apiName))}
      className="ms-1.5 inline-flex size-4 shrink-0 items-center justify-center self-center text-text-muted hover:text-text"
    >
      <Eye aria-hidden className="size-3.5" />
    </Button>
  );
}

/**
 * A masked value in a form. It is never edited in place: whoever may see it shows it first, and
 * anybody else empties it and enters the whole new value.
 */
export function MaskedInput({
  id,
  field,
  value,
  onChange,
  hideLabel,
  disabled,
  errorMessage,
}: {
  id: string;
  field: FieldDefinition;
  value: string;
  onChange: (value: FieldValue) => void;
  hideLabel?: boolean;
  disabled?: boolean;
  errorMessage?: string;
}) {
  const t = useUiTranslations();
  const masks = useRecordMasks();
  const hint = `${id}-mask`;
  return (
    <div className="flex flex-col gap-1" data-masked-input={field.apiName}>
      <div className="flex items-center gap-2">
        {hideLabel ? null : <span className="text-text-muted">{field.label}</span>}
        <input
          id={id}
          readOnly
          value={value}
          aria-label={field.label}
          aria-describedby={hint}
          aria-invalid={errorMessage ? true : undefined}
          className="min-w-0 flex-1 rounded-sm border border-panel-border bg-bg px-2 py-1 text-md text-text"
        />
        {masks && isLiftable(field, value) ? (
          <Button
            variant="secondary"
            size="compact"
            isDisabled={disabled || masks.busy}
            aria-label={t("recordUi.masking.show", { label: field.label })}
            onPress={() =>
              void masks.lift(field.apiName).then((real) => real !== undefined && onChange(real))
            }
          >
            {t("recordUi.masking.showShort")}
          </Button>
        ) : null}
        {field.readOnly ? null : (
          <Button
            variant="secondary"
            size="compact"
            isDisabled={disabled}
            aria-label={t("recordUi.masking.clear", { label: field.label })}
            onPress={() => onChange(null)}
          >
            {t("recordUi.masking.clearShort")}
          </Button>
        )}
      </div>
      <span id={hint} className="text-sm text-text-muted">
        {errorMessage ?? t(`recordUi.masking.${isClosed(field) ? "closedHint" : "openHint"}`)}
      </span>
    </div>
  );
}

/** An address people can write to; a mask of one is only text. */
export function MailAddress({ address, className }: { address: string; className?: string }) {
  if (isMaskText(address)) return <span>{address}</span>;
  return (
    <Link href={`mailto:${address}`} variant="body" laterModule="M10" className={className}>
      {address}
    </Link>
  );
}

export { enteredField, isMaskText };
