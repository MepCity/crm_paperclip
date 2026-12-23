import type {
  ButtonOutcome,
  ButtonPress,
  OfferedButton,
  OfferedLink,
} from "@crm/core/custom-actions";
import { apiFetch } from "@/lib/api/client/fetch";

/** The page asks for these itself, so an ended session must not take it to sign-in. */
const unasked = { background: true };

const ofModule = (module: string) => `module=${encodeURIComponent(module)}`;

export const fetchLinks = async (orgSlug: string, module: string) =>
  (
    (await apiFetch(orgSlug, `/crm/v2.2/settings/custom_links?${ofModule(module)}`, unasked)) as {
      data: OfferedLink[];
    }
  ).data;

export const fetchLinkAddress = async (
  orgSlug: string,
  module: string,
  id: string,
  recordId: string,
) =>
  (
    (await apiFetch(
      orgSlug,
      `/crm/v2.2/settings/custom_links/${encodeURIComponent(id)}/open?${ofModule(module)}`,
      { method: "POST", read: true, body: { record_id: recordId } },
    )) as { address: string }
  ).address;

const BUTTONS = "/crm/v2.2/settings/custom_buttons";

export const fetchButtons = async (orgSlug: string, module: string) =>
  (
    (await apiFetch(orgSlug, `${BUTTONS}?${ofModule(module)}`, unasked)) as {
      data: OfferedButton[];
    }
  ).data;

const pressBody = (press: ButtonPress) =>
  "form" in press
    ? { record_id: press.recordId, form: press.form }
    : { record_ids: press.recordIds };

/** Runs the function or starts the kiosk of a button. */
export const startButton = async (
  orgSlug: string,
  module: string,
  id: string,
  press: ButtonPress,
  fresh = false,
) =>
  (await apiFetch(orgSlug, `${BUTTONS}/${encodeURIComponent(id)}/start?${ofModule(module)}`, {
    method: "POST",
    body: { ...pressBody(press), ...(fresh ? { fresh } : {}) },
  })) as ButtonOutcome;

export const fetchButtonAddress = async (
  orgSlug: string,
  module: string,
  id: string,
  press: ButtonPress,
) =>
  (
    (await apiFetch(orgSlug, `${BUTTONS}/${encodeURIComponent(id)}/open?${ofModule(module)}`, {
      method: "POST",
      read: true,
      body: pressBody(press),
    })) as { address: string }
  ).address;
