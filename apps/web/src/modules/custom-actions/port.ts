import type { CustomLinkInput } from "@crm/core/custom-actions";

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

export interface LinkActions {
  save(
    stored: { id: string; revision: number } | null,
    input: CustomLinkInput,
  ): Promise<ActionResult>;
  remove(id: string): Promise<ActionResult>;
}
