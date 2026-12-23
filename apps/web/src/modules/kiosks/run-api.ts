import type {
  KioskAnswer,
  KioskLink,
  KioskLogEntry,
  KioskRunView,
  KioskStart,
  KioskViewItem,
  StartKioskInput,
} from "@crm/core/kiosks";
import { apiFetch } from "@/lib/api/client/fetch";

export type { KioskAnswer, KioskLink, KioskLogEntry, KioskRunView, KioskStart, KioskViewItem };

export interface OfferedKiosk {
  id: string;
  title: string;
  description: string;
}

const run = (id: string) => `/crm/v2.2/kiosk_runs/${encodeURIComponent(id)}`;

export const startKiosk = async (orgSlug: string, body: StartKioskInput) =>
  (await apiFetch(orgSlug, "/crm/v2.2/kiosk_runs", { method: "POST", body })) as KioskStart;

export const fetchKioskRun = async (orgSlug: string, id: string) =>
  (await apiFetch(orgSlug, run(id))) as KioskRunView;

export const answerKiosk = async (orgSlug: string, id: string, body: KioskAnswer) =>
  (await apiFetch(orgSlug, run(id), { method: "POST", body })) as KioskRunView;

export const leaveKiosk = async (orgSlug: string, id: string) => {
  await apiFetch(orgSlug, run(id), { method: "DELETE" });
};

/** Kiosks that open from the home page, or from the records of a module. */
export const fetchOfferedKiosks = async (orgSlug: string, module?: string) =>
  (
    (await apiFetch(
      orgSlug,
      `/crm/v2.2/kiosk_places${module ? `?module=${encodeURIComponent(module)}` : ""}`,
    )) as { items: OfferedKiosk[] }
  ).items;
