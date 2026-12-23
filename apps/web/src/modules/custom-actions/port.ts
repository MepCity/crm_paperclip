import type { CustomButtonInput, CustomLinkInput } from "@crm/core/custom-actions";
import type { ComponentVariable } from "@crm/core/ui-components/model";

export type ActionResult =
  | { status: "success" }
  | { status: "error"; message: string; fieldErrors?: Record<string, string[]> };

/** What the settings of links and buttons need to show; field labels are the stored ones. */
export interface ActionSettingsData {
  fields: readonly { apiName: string; label: string; custom: boolean }[];
  profiles: readonly { id: string; name: string }[];
  /** User id to name, former members included. */
  names: Readonly<Record<string, string>>;
}

/** The entry a form was opened with; null for a new one. */
export type StoredAction = { id: string; revision: number } | null;

export interface LinkActions {
  save(stored: StoredAction, input: CustomLinkInput): Promise<ActionResult>;
  remove(id: string): Promise<ActionResult>;
}

export interface ButtonSettingsData extends ActionSettingsData {
  layouts: readonly { id: string; label: string }[];
  webTabs: readonly { id: string; name: string }[];
  /** Published interface components a button can open. */
  components: readonly { id: string; name: string; variables: readonly ComponentVariable[] }[];
}

export type SaveButton = (stored: StoredAction, input: CustomButtonInput) => Promise<ActionResult>;
