import type { AbDesign, AbTestSummary, AbTestView, SaveAbTest } from "@crm/core/webforms/ab-model";
import { apiFetch } from "@/lib/api/client/fetch";

const BASE = "/crm/v2.1/settings/webforms/ab_tests";
const one = async (request: Promise<unknown>) => ((await request) as { test: AbTestView }).test;

export const fetchAbTests = async (orgSlug: string) =>
  ((await apiFetch(orgSlug, BASE)) as { tests: AbTestSummary[] }).tests;
export const fetchAbTest = (orgSlug: string, id: string) => one(apiFetch(orgSlug, `${BASE}/${id}`));
export const createAbTest = (orgSlug: string, body: { name: string; formId: string }) =>
  one(apiFetch(orgSlug, BASE, { method: "POST", body }));
export const saveAbTest = (orgSlug: string, id: string, body: SaveAbTest) =>
  one(apiFetch(orgSlug, `${BASE}/${id}`, { method: "PUT", body }));
export const deleteAbTest = (orgSlug: string, id: string) =>
  apiFetch(orgSlug, `${BASE}/${id}`, { method: "DELETE" });
export const runAbAction = (
  orgSlug: string,
  id: string,
  action: "start" | "stop" | "pause" | "resume",
) => one(apiFetch(orgSlug, `${BASE}/${id}/actions/${action}`, { method: "POST" }));
export const publishAbVariant = (orgSlug: string, id: string, variantId: string) =>
  one(apiFetch(orgSlug, `${BASE}/${id}/actions/publish`, { method: "POST", body: { variantId } }));
export const previewAbDesign = async (
  orgSlug: string,
  id: string,
  { fields, buttonLabel, style }: AbDesign,
) =>
  (
    (await apiFetch(orgSlug, `${BASE}/${id}/preview`, {
      method: "POST",
      body: { fields, buttonLabel, style },
      read: true,
    })) as { html: string }
  ).html;
