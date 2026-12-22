import type { MessageKey } from "@/i18n/catalogs";

/** Message keys of the fixed copy shared by record form screen and composite field inputs. */
export const RECORD_FORM_COPY = {
  copyAddress: "records.actions.copyAddress",
  clearAll: "records.actions.clearAll",
  currencyInformation: "records.form.currencyInfo",
  coordinatesFallback: "recordUi.form.coordinates",
  longitudeFallback: "recordUi.form.longitude",
} as const satisfies Record<string, MessageKey>;
