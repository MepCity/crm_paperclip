import type {
  CreateKioskInput,
  KioskDefinition,
  KioskFunctionInfo,
  KioskHead,
  RecordSource,
} from "@crm/core/kiosks/model";
import type { FieldDefinition } from "@crm/core/records";

/** Failed calls carry a sentence for the user; `fields` maps a place to codes or sentences. */
export type KioskResult<T = null> =
  | { ok: true; value: T }
  | {
      ok: false;
      message: string;
      fields?: Readonly<Record<string, readonly string[]>>;
    };

export interface KioskVersion {
  head: KioskHead;
  definition: KioskDefinition;
}
export interface Named {
  id: string;
  name: string;
}
export type KioskModule = NonNullable<CreateKioskInput["module"]>;

/** What the panels of the builder offer to choose from, in the interface language. */
export interface BuilderKit {
  definition: KioskDefinition;
  /** Module of the record the kiosk opens on. */
  module: KioskModule | null;
  modules: readonly { id: KioskModule; label: string }[];
  users: readonly Named[];
  /** Allowed functions of the organization; null when the person is not an administrator. */
  functions: readonly KioskFunctionInfo[] | null;
  /** Empty until the module is loaded; asking for it loads it. */
  fieldsOf: (module: string) => readonly FieldDefinition[];
  load: (module: string) => void;
  references: readonly FieldDefinition[];
  sources: readonly RecordSource[];
}
