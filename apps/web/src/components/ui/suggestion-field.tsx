"use client";

import "@/components/parts.css";
import { useContext } from "react";
import {
  ComboBox,
  ComboBoxStateContext,
  FieldError,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
} from "react-aria-components";
import type { TextFieldProps } from "./text-field";

/** Suggestions supplement free text; choosing one never makes the field a picklist. */
export function SuggestionField({
  label,
  hideLabel,
  value,
  onChange,
  suggestions,
  errorMessage,
  maxLength,
  ...props
}: Omit<TextFieldProps, "errorMessage" | "validate"> & {
  suggestions: readonly string[];
  errorMessage?: string;
}) {
  return (
    <ComboBox
      {...props}
      allowsCustomValue
      menuTrigger="input"
      selectedKey={null}
      inputValue={value ?? ""}
      onInputChange={onChange}
      onSelectionChange={(key) => {
        if (key !== null) onChange?.(String(key));
      }}
      defaultItems={suggestions.map((label) => ({ id: label, label }))}
      className="flex flex-col gap-1"
    >
      <Label className={hideLabel ? "sr-only" : "record-label text-md"}>{label}</Label>
      <SuggestionInput maxLength={maxLength} />
      <FieldError className="record-form-validation-error">{errorMessage}</FieldError>
      <Popover
        className="choice-scroll-panel record-choice-panel"
        style={{ width: "var(--trigger-width)" }}
        placement="bottom start"
      >
        <ListBox<{ id: string; label: string }> className="choice-scroll-list record-choice-list">
          {(item) => (
            <ListBoxItem id={item.id} textValue={item.label} className="record-choice-row">
              {item.label}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </ComboBox>
  );
}

function SuggestionInput({ maxLength }: { maxLength?: number }) {
  const state = useContext(ComboBoxStateContext);
  return (
    <Input
      className="record-control"
      maxLength={maxLength}
      onFocus={({ currentTarget }) => {
        if (!currentTarget.readOnly && !currentTarget.hasAttribute("data-validation-focus"))
          state?.open(null, "manual");
      }}
      onClick={() => state?.open(null, "manual")}
    />
  );
}
