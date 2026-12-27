"use client";

import type { FieldDefinition, PicklistOption } from "@crm/core/records";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DecimalField, type DecimalValue } from "@/components/ui/decimal-field";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { RecordChoice } from "@/components/ui/record-choice";
import { TextField, type TextFieldProps } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { FieldGroup } from "./field-group";
import { picklistChoices } from "./field-input";
import { RECORD_FORM_COPY } from "./record-form-copy";

export interface PrefixInputProps extends Omit<TextFieldProps, "prefix"> {
  prefixLabel: string;
  prefixId?: string;
  prefixDisabled?: boolean;
  prefixRequired?: boolean;
  prefixErrorMessage?: string;
  prefixValue: string | null;
  onPrefixChange: (value: string | null) => void;
  options: readonly PicklistOption[];
}
export function PrefixInput({
  prefixLabel,
  prefixId,
  prefixDisabled,
  prefixRequired,
  prefixErrorMessage,
  prefixValue,
  onPrefixChange,
  options,
  ...props
}: PrefixInputProps) {
  const t = useUiTranslations();
  return (
    <TextField
      {...props}
      prefix={
        <div className="record-prefix-select">
          <RecordChoice
            id={prefixId}
            label={prefixLabel}
            errorMessage={prefixErrorMessage}
            required={prefixRequired}
            hideLabel
            prefix
            mutedEmpty
            value={prefixValue}
            onChange={onPrefixChange}
            options={picklistChoices(options, prefixValue, t("records.form.multiselectNone"))}
            disabled={prefixDisabled || props.isDisabled || props.isReadOnly}
          />
          <span className="record-prefix-divider" aria-hidden />
        </div>
      }
    />
  );
}

export function TextPrefixInput({ prefix, ...props }: TextFieldProps & { prefix: string }) {
  return (
    <TextField {...props} prefix={<span className="record-prefix pl-(--space-3)">{prefix}</span>} />
  );
}

export interface CoordinatesInputProps {
  id?: string;
  label: string;
  /** Text is an entry that is not a valid coordinate yet. */
  latitude: DecimalValue;
  longitude: DecimalValue;
  onChange: (value: { latitude: DecimalValue; longitude: DecimalValue }) => void;
  disabled?: boolean;
  longitudeId?: string;
  longitudeErrorMessage?: string;
  latitudeLabel?: string;
  longitudeLabel?: string;
  clearLabel?: string;
  hideClearAction?: boolean;
  errorMessage?: string;
}
export function CoordinatesInput({
  id,
  label,
  latitude,
  longitude,
  onChange,
  disabled,
  longitudeId,
  longitudeErrorMessage,
  latitudeLabel: latitudeLabelProp,
  longitudeLabel: longitudeLabelProp,
  clearLabel: clearLabelProp,
  hideClearAction = false,
  errorMessage,
}: CoordinatesInputProps) {
  const t = useUiTranslations();
  const latitudeLabel = latitudeLabelProp ?? t("recordUi.form.latitude");
  const longitudeLabel = longitudeLabelProp ?? t(RECORD_FORM_COPY.longitudeFallback);
  const clearLabel = clearLabelProp ?? t(RECORD_FORM_COPY.clearAll);
  return (
    <fieldset aria-label={label} className="record-form-coordinates flex items-start gap-2">
      <DecimalField
        id={id}
        label={latitudeLabel}
        hideLabel
        placeholder={latitudeLabel}
        value={latitude}
        minValue={-90}
        maxValue={90}
        isDisabled={disabled}
        isInvalid={Boolean(errorMessage)}
        errorMessage={errorMessage}
        validationBehavior="aria"
        maximumFractionDigits={9}
        onChange={(next) => onChange({ latitude: next, longitude })}
      />
      <DecimalField
        id={longitudeId}
        label={longitudeLabel}
        hideLabel
        placeholder={longitudeLabel}
        value={longitude}
        minValue={-180}
        maxValue={180}
        isDisabled={disabled}
        isInvalid={Boolean(longitudeErrorMessage)}
        errorMessage={longitudeErrorMessage}
        validationBehavior="aria"
        maximumFractionDigits={9}
        onChange={(next) => onChange({ latitude, longitude: next })}
      />
      {hideClearAction ? null : (
        <Button
          variant="ghost"
          isDisabled={disabled}
          onPress={() => onChange({ latitude: null, longitude: null })}
        >
          {clearLabel}
        </Button>
      )}
    </fieldset>
  );
}

export interface AddressFieldGroupModel {
  parent: FieldDefinition;
  subfieldApiNames: readonly string[];
}

export interface CopyAddressGroup {
  id: string;
  label: string;
  subfieldApiNames: readonly string[];
}

export interface CopyAddressMenuProps {
  groups: readonly CopyAddressGroup[];
  disabled?: boolean;
  onCopy: (fromId: string, toId: string) => void;
}

export function CopyAddressMenu({ groups, disabled, onCopy }: CopyAddressMenuProps) {
  const t = useUiTranslations();
  if (groups.length !== 2) return null;
  const items = groups.flatMap((from) =>
    groups
      .filter((to) => to.id !== from.id)
      .map((to) => ({
        id: `${from.id}->${to.id}`,
        label: `${from.label} → ${to.label}`,
        fromId: from.id,
        toId: to.id,
      })),
  );
  return (
    <MenuTrigger>
      <Button variant="recordSecondary" size="record" isDisabled={disabled}>
        {t("records.actions.copyAddress")}
      </Button>
      <Menu
        aria-label={t("records.actions.copyAddress")}
        onAction={(key) => {
          const item = items.find((entry) => entry.id === String(key));
          if (item) onCopy(item.fromId, item.toId);
        }}
      >
        {items.map((item) => (
          <MenuItem key={item.id} id={item.id}>
            {item.label}
          </MenuItem>
        ))}
      </Menu>
    </MenuTrigger>
  );
}

export interface AddressFieldGroupsProps {
  groups: readonly AddressFieldGroupModel[];
  disabled?: boolean;
  clearLabel?: string;
  renderGroupFields: (parent: FieldDefinition) => ReactNode;
  onClearGroup: (subfieldApiNames: readonly string[]) => void;
}

export function AddressFieldGroups({
  groups,
  disabled,
  clearLabel: clearLabelProp,
  renderGroupFields,
  onClearGroup,
}: AddressFieldGroupsProps) {
  const t = useUiTranslations();
  const clearLabel = clearLabelProp ?? t(RECORD_FORM_COPY.clearAll);
  const dual = groups.length > 1;
  return (
    <div
      className={dual ? "record-form-address-groups record-form-address-groups--dual" : undefined}
      data-record-form-address-groups={dual ? "dual" : "single"}
    >
      {groups.map((group) => (
        <FieldGroup key={group.parent.apiName} name={group.parent.label}>
          {renderGroupFields(group.parent)}
          <button
            type="button"
            className="record-form-clear-address"
            disabled={disabled}
            onClick={() => onClearGroup(group.subfieldApiNames)}
          >
            <span>{clearLabel}</span>
          </button>
        </FieldGroup>
      ))}
    </div>
  );
}
