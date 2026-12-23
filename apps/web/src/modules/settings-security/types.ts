import type { AuditAction, HistoryPage, LoginOutcome } from "@crm/core/audit-log/model";

/** Instants `[from, before)` as ISO text. */
export interface Period {
  from?: string;
  before?: string;
}
export interface AuditFilters extends Period {
  /** `setting:<area>` or `record:<module>`. */
  entity?: string;
  action?: AuditAction;
  userId?: string;
}
export interface LoginFilters extends Period {
  userId?: string;
  outcome?: LoginOutcome;
}
export type LoadPage<F, T> = (filters: F, cursor: string | null) => Promise<HistoryPage<T>>;
export type SecurityUser = { id: string; name: string };
