"use server";

import { storedNames } from "@crm/core";
import {
  AUDIT_ACTIONS,
  type AuditEntry,
  type HistoryPage,
  LOGIN_OUTCOMES,
  type LoginEntry,
  listAudit,
  listLogins,
} from "@crm/core/audit-log";
import { requireActionPermission } from "@/lib/access/action-guard";
import { requireOrgContext } from "@/lib/session";
import { auditedRecord } from "@/server/audit-log/readable";
import type { AuditFilters, LoginFilters } from "./types";

const ACCESS = { admin: "userManagement" } as const;

const text = (value: unknown) => (typeof value === "string" && value ? value : null);
const instant = (value: unknown) => {
  const date = new Date(text(value) ?? Number.NaN);
  return Number.isNaN(date.getTime()) ? null : date;
};

export async function loadAuditLogAction(
  orgSlug: string,
  filters: AuditFilters,
  cursor: string | null,
  /** For a file, which names people as they are stored and not in the order the reader chose. */
  forFile = false,
): Promise<HistoryPage<AuditEntry>> {
  const ctx = await requireOrgContext(orgSlug);
  await requireActionPermission(ctx, ACCESS);
  const reader = forFile ? storedNames(ctx) : ctx;
  const query = {
    entity: text(filters.entity),
    action: AUDIT_ACTIONS.find((action) => action === filters.action) ?? null,
    actorId: text(filters.userId),
    from: instant(filters.from),
    before: instant(filters.before),
    cursor: text(cursor),
  };
  return listAudit(reader, query, auditedRecord(reader));
}

export async function loadLoginHistoryAction(
  orgSlug: string,
  filters: LoginFilters,
  cursor: string | null,
): Promise<HistoryPage<LoginEntry>> {
  const ctx = await requireOrgContext(orgSlug);
  await requireActionPermission(ctx, ACCESS);
  return listLogins(ctx, {
    userId: text(filters.userId),
    outcome: LOGIN_OUTCOMES.find((outcome) => outcome === filters.outcome) ?? null,
    from: instant(filters.from),
    before: instant(filters.before),
    cursor: text(cursor),
  });
}
