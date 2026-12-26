import type { ButtonPress } from "@crm/core/custom-actions";
import type { QueryResult } from "@crm/core/queries";
import type { OpenedComponent, OpenedFrom } from "@crm/core/ui-components/model";
import { apiFetch } from "@/lib/api/client/fetch";

export interface OfferedComponent {
  id: string;
  title: string;
}
const BASE = "/crm/v2.2/ui_components";

export const fetchRecordComponents = async (orgSlug: string, module: string) =>
  (
    (await apiFetch(orgSlug, `${BASE}?module=${encodeURIComponent(module)}`, {
      background: true,
    })) as { items: OfferedComponent[] }
  ).items;

/** The place or the button somebody opened, and the record it stands on. */
export type Opening =
  | { from: Extract<OpenedFrom, { kind: "place" | "web_tab" }>; recordId?: string }
  | { from: Extract<OpenedFrom, { kind: "button" }>; press: ButtonPress };

export const openComponent = async (orgSlug: string, opening: Opening) =>
  (await apiFetch(orgSlug, `${BASE}/open`, {
    method: "POST",
    read: true,
    body:
      "press" in opening
        ? {
            from: opening.from,
            ...("form" in opening.press
              ? { record_id: opening.press.recordId, form: opening.press.form }
              : { record_ids: opening.press.recordIds }),
          }
        : { from: opening.from, record_id: opening.recordId ?? null },
  })) as OpenedComponent;

export const askComponent = async (
  orgSlug: string,
  from: OpenedFrom,
  query: string,
  params: Record<string, string>,
) =>
  (await apiFetch(orgSlug, `${BASE}/query`, {
    method: "POST",
    read: true,
    body: { from, query, params },
  })) as QueryResult;
