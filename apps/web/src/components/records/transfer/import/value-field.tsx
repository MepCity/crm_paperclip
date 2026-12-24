"use client";

import { Select, SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import type { MappingField } from "./mapping-step";

const EMPTY = "";

/** A value typed in the wizard: chosen where the field has a list, else written. */
export function ValueField({
  field,
  ...props
}: {
  field: MappingField | undefined;
  label: string;
  hideLabel?: boolean;
  isDisabled?: boolean;
  value: string;
  onChange(value: string): void;
}) {
  const t = useUiTranslations();
  const options =
    field?.type === "boolean"
      ? [
          { value: "true", label: t("records.transfer.yes") },
          { value: "false", label: t("records.transfer.no") },
        ]
      : field?.options;
  if (!options?.length) return <TextField {...props} />;
  const { value, onChange, ...rest } = props;
  return (
    <Select
      {...rest}
      items={[
        { id: EMPTY, name: t("records.transfer.none") },
        // "No value" is what an empty choice says already.
        ...options
          .filter((option) => option.value !== "-None-")
          .map((option) => ({ id: option.value, name: option.label })),
      ]}
      selectedKey={value}
      onSelectionChange={(key) => onChange(String(key ?? EMPTY))}
    >
      {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
    </Select>
  );
}
