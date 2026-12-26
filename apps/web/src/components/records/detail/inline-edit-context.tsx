"use client";

import type { FieldDefinition, RecordInput } from "@crm/core/records";
import { createContext, type ReactNode, useContext, useState } from "react";
import type { EditorSave } from "@/components/records/conflict/use-record-conflict";
import type { OwnerOption } from "../form/field-input";

export interface InlineEditContextValue {
  /** Module of the record on the page. */
  module?: string;
  recordId?: string;
  activeId: string | null;
  activate: (id: string | null) => void;
  eligible: (field: FieldDefinition) => boolean;
  save: (input: RecordInput, seen?: RecordInput) => EditorSave;
  /** The field with only the options the record's other values allow. */
  offered?: (field: FieldDefinition) => FieldDefinition;
  users?: readonly OwnerOption[];
  ownerNames?: Readonly<Record<string, string>>;
  recordPath?: (module: string, id: string) => string;
}
const InlineEditContext = createContext<InlineEditContextValue | null>(null);
export const useInlineEdit = () => useContext(InlineEditContext);

export function InlineEditProvider({
  children,
  module,
  recordId,
  eligible,
  save,
  offered,
  users,
  ownerNames,
  recordPath,
}: {
  children: ReactNode;
  module?: string;
  recordId?: string;
  eligible: InlineEditContextValue["eligible"];
  save: InlineEditContextValue["save"];
  offered?: InlineEditContextValue["offered"];
  users?: readonly OwnerOption[];
  ownerNames?: Readonly<Record<string, string>>;
  recordPath?: (module: string, id: string) => string;
}) {
  const [activeId, activate] = useState<string | null>(null);
  const resolvedOwnerNames =
    ownerNames ?? (users ? Object.fromEntries(users.map((u) => [u.id, u.name])) : undefined);
  return (
    <InlineEditContext.Provider
      value={{
        module,
        recordId,
        activeId,
        activate,
        eligible,
        save,
        offered,
        users,
        ownerNames: resolvedOwnerNames,
        recordPath,
      }}
    >
      {children}
    </InlineEditContext.Provider>
  );
}
