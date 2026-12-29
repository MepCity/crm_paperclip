"use client";

import type { FieldDefinition, FieldValue, ModuleMetadata, RecordInput } from "@crm/core/records";
import {
  type ButtonState,
  buttonState,
  type WizardReader,
  type WizardState,
  wayFields,
  wayTo,
  wizardState,
} from "@crm/core/wizards/flow";
import {
  screenFields,
  type WizardButton,
  type WizardScreen,
  wizardPath,
} from "@crm/core/wizards/model";
import { useMemo, useRef, useState } from "react";
import { type FormRules, normalizeFormValue } from "@/components/records/form/form-model";
import type { WizardUse } from "@/server/wizard-use";
import { wizardFormFields } from "./fields";

type Values = Readonly<Record<string, FieldValue | undefined>>;

export interface WizardForm {
  id: string;
  /** Names the save, and the draft it may be kept as. */
  token: string;
  path: readonly WizardScreen[];
  screen: WizardScreen;
  index: number;
  state: WizardState;
  input: RecordInput;
  buttons: readonly { button: WizardButton; state: ButtonState }[];
  /** Every field of the wizard, for finding out what is a value of its own. */
  asked: ReadonlySet<string>;
  /** Fields of the screens walked so far, this one included. */
  walked: ReadonlySet<string>;
  /** What is written together with a field, such as the parts of an address. */
  companionsOf: (field: string) => readonly string[];
  goTo: (screenId: string) => void;
  /** Opens the first screen that asks one of these fields. */
  reveal: (names: readonly string[]) => void;
  /** Names of the fields on the way to a save button. */
  wayOf: (button: WizardButton) => ReadonlySet<string>;
}

/** Where a person stands in a wizard and what its rules make of the values entered so far. */
export function useWizardForm(
  use: WizardUse | undefined,
  form: {
    metadata: ModuleMetadata;
    rules: FormRules;
    /** The fields of the form, by which typed values are read. */
    fields: readonly FieldDefinition[];
    mode: "create" | "edit";
    values: Values;
    stored: Readonly<RecordInput> | undefined;
    runtime: Omit<WizardReader["runtime"], "now">;
  },
): WizardForm | undefined {
  const wizard = use?.wizard ?? undefined;
  const [token] = useState(() => use?.draft?.id ?? crypto.randomUUID());
  const [current, setCurrent] = useState(use?.draft?.screenId ?? "");
  const now = useRef(new Date());
  const { metadata, rules, fields, mode, values, stored } = form;
  const { companions } = useMemo(() => wizardFormFields(metadata, rules), [metadata, rules]);
  const path = useMemo(() => (wizard ? wizardPath(wizard.definition) : []), [wizard]);
  const byName = useMemo(
    () => new Map(metadata.fields.map((field) => [field.apiName, field])),
    [metadata],
  );
  if (!wizard || !path[0] || !use) return undefined;

  const index = Math.max(
    0,
    path.findIndex(({ id }) => id === current),
  );
  const screen = path[index] ?? path[0];
  const reader: WizardReader = {
    mode,
    profileId: use.profileId,
    runtime: { ...form.runtime, now: now.current, stored: true },
    fields: byName,
    companions,
    base: stored ?? {},
  };
  const typed = Object.fromEntries(
    fields.map((field) => [field.apiName, normalizeFormValue(field, values[field.apiName])]),
  );
  const state = wizardState(path.slice(0, index + 1), typed, reader);
  const asked = wayFields(path, companions);
  const walked = wayFields(path.slice(0, index + 1), companions);
  return {
    id: wizard.id,
    token,
    path,
    screen,
    index,
    state,
    input: Object.fromEntries(
      Object.entries(typed).filter(
        ([name, value]) => walked.has(name) && value !== undefined && !byName.get(name)?.masked,
      ),
    ) as RecordInput,
    buttons: screen.buttons.map((button) => ({
      button,
      state: buttonState(button, state.values, reader),
    })),
    asked,
    walked,
    companionsOf: (name) => companions[name] ?? [],
    goTo: setCurrent,
    reveal: (names) => {
      const wanted = new Set(names);
      const holder = path.find((one) =>
        screenFields(one).some(
          (name) => wanted.has(name) || companions[name]?.some((other) => wanted.has(other)),
        ),
      );
      if (holder) setCurrent(holder.id);
    },
    wayOf: (button) => wayFields(wayTo(wizard.definition, button.id)?.screens ?? [], companions),
  };
}
