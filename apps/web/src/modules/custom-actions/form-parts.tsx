"use client";

import { ADDRESS_ENCODINGS, type AddressEncoding } from "@crm/core/custom-actions/address";
import { formatDateTime } from "@crm/core/format";
import type { ReactNode } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { MultiSelect } from "@/components/ui/multi-select";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import type { ActionSettingsData } from "./port";

const ENCODING_NAMES: Record<AddressEncoding, MessageKey> = {
  "UTF-8": "customActions.encodingNames.unicode",
  "UTF-16": "customActions.encodingNames.unicode",
  "ISO-8859-1": "customActions.encodingNames.western",
  "ISO-8859-9": "customActions.encodingNames.turkish",
  GB2312: "customActions.encodingNames.simplified",
  Big5: "customActions.encodingNames.traditional",
  Shift_JIS: "customActions.encodingNames.japanese",
};

/** A label above a control, with the message of a refusal below it. */
export function Labelled({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the control is the child */}
      <label className="flex flex-col gap-1 text-text-muted">
        <span>{label}</span>
        {children}
      </label>
      {error ? (
        <p role="alert" className="text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function EncodingChoice({
  label,
  value,
  onChange,
}: {
  label: string;
  value: AddressEncoding;
  onChange: (value: AddressEncoding) => void;
}) {
  const t = useUiTranslations();
  return (
    <Labelled label={`${label} *`}>
      <select
        className={controlClass}
        value={value}
        onChange={(event) => onChange(event.target.value as AddressEncoding)}
      >
        {ADDRESS_ENCODINGS.map((encoding) => (
          <option key={encoding} value={encoding}>
            {`${t(ENCODING_NAMES[encoding])} (${encoding})`}
          </option>
        ))}
      </select>
    </Labelled>
  );
}

export function ProfileChoice({
  label,
  data,
  value,
  error,
  onChange,
}: {
  label: string;
  data: ActionSettingsData;
  value: readonly string[];
  error?: string;
  onChange: (value: string[]) => void;
}) {
  const t = useUiTranslations();
  return (
    <MultiSelect
      showLabel
      label={`${label} *`}
      placeholder={t("customActions.chooseProfiles")}
      options={data.profiles.map(({ id, name }) => ({ id, label: name }))}
      value={value}
      errorMessage={error}
      onChange={onChange}
    />
  );
}

/** Profiles that still exist; a deleted one gives nobody access. */
export const livingProfiles = (data: ActionSettingsData, ids: readonly string[]) =>
  data.profiles.filter(({ id }) => ids.includes(id));

export function ProfileNames({ data, ids }: { data: ActionSettingsData; ids: readonly string[] }) {
  const t = useUiTranslations();
  const names = livingProfiles(data, ids).map(({ name }) => name);
  return <>{names.length ? names.join(", ") : t("customActions.noProfiles")}</>;
}

export function LastModified({
  data,
  by,
  at,
}: {
  data: ActionSettingsData;
  by: string;
  at: string;
}) {
  const format = useFormat();
  return (
    <>
      <span className="block">{data.names[by] ?? "—"}</span>
      <span className="block text-text-muted">{formatDateTime(at, format)}</span>
    </>
  );
}
