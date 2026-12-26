import { apiFetch } from "@/lib/api/client/fetch";
import type { EditorChoices } from "@/modules/automation-rules/types";
import type {
  ApprovalCounts,
  ApprovalDetail,
  ApprovalHistoryItem,
  ApprovalListItem,
  ApprovalProcess,
  ApproverOptions,
  DecisionAction,
  DecisionInput,
  HistoryMeta,
  Page,
  ProcessKind,
  RecordApprovalStatus,
  UpdateProcessInput,
} from "./types";

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      query.set(key, String(value));
    }
  }
  const str = query.toString();
  return str ? `?${str}` : "";
}

export async function fetchApprovalCounts(orgSlug: string): Promise<ApprovalCounts> {
  const res = (await apiFetch(orgSlug, "/crm/v2.2/approvals/counts")) as ApprovalCounts;
  return res ?? { blueprint: 0, approval: 0, review: 0, image_validation: 0 };
}

export async function fetchQueue(
  orgSlug: string,
  params: {
    type?: string;
    status?: string;
    module?: string;
    scope?: "mine" | "all";
    cursor?: string;
    limit?: number;
    record?: string;
    process?: string;
    submitter?: string;
    owner?: string;
    from?: string;
    to?: string;
    sort?: string;
  },
  signal?: AbortSignal,
): Promise<Page<ApprovalListItem>> {
  const path = `/crm/v2.2/approvals${buildQuery(params)}`;
  const res = (await apiFetch(
    orgSlug,
    path,
    signal ? { signal } : {},
  )) as Page<ApprovalListItem> | null;
  return res ?? { items: [], nextCursor: null };
}

export async function fetchApprovalDetail(orgSlug: string, id: string): Promise<ApprovalDetail> {
  return (await apiFetch(
    orgSlug,
    `/crm/v2.2/approvals/${encodeURIComponent(id)}`,
  )) as ApprovalDetail;
}

export async function decideApprovalAction(
  orgSlug: string,
  id: string,
  action: DecisionAction,
  body?: DecisionInput,
): Promise<ApprovalDetail> {
  return (await apiFetch(
    orgSlug,
    `/crm/v2.2/approvals/${encodeURIComponent(id)}/actions/${encodeURIComponent(action)}`,
    {
      method: "POST",
      body: body ?? {},
    },
  )) as ApprovalDetail;
}

export async function fetchHistoryMeta(orgSlug: string, type = "review"): Promise<HistoryMeta> {
  const res = (await apiFetch(
    orgSlug,
    `/crm/v2.2/approvals/history/meta${buildQuery({ type })}`,
  )) as HistoryMeta | null;
  return res ?? { types: ["approval", "review"], actions: [], modules: [], users: [] };
}

export async function fetchHistory(
  orgSlug: string,
  params: {
    type?: string;
    module?: string;
    user?: string;
    action?: string;
    from?: string;
    to?: string;
    cursor?: string;
    limit?: number;
  },
): Promise<Page<ApprovalHistoryItem>> {
  const path = `/crm/v2.2/approvals/history${buildQuery(params)}`;
  const res = (await apiFetch(orgSlug, path)) as Page<ApprovalHistoryItem> | null;
  return res ?? { items: [], nextCursor: null };
}

/* Process setup: approval and review processes share one shape */

const COLLECTION = { approval: "approval_processes", review: "review_processes" } as const;
const setupPath = (kind: ProcessKind, rest = "") => `/crm/v2.1/settings/${COLLECTION[kind]}${rest}`;

function processList(kind: ProcessKind, body: unknown): ApprovalProcess[] {
  return (body as Record<string, ApprovalProcess[]> | null)?.[COLLECTION[kind]] ?? [];
}

export async function fetchProcesses(
  orgSlug: string,
  kind: ProcessKind,
): Promise<ApprovalProcess[]> {
  return processList(kind, await apiFetch(orgSlug, setupPath(kind)));
}

export async function fetchProcess(
  orgSlug: string,
  kind: ProcessKind,
  id: string,
): Promise<ApprovalProcess> {
  return (await apiFetch(
    orgSlug,
    setupPath(kind, `/${encodeURIComponent(id)}`),
  )) as ApprovalProcess;
}

/** Everyone a step may name; both process kinds share the list. */
export async function fetchApproverOptions(
  orgSlug: string,
  module?: string,
): Promise<ApproverOptions & Pick<EditorChoices, "savedActions" | "functions">> {
  return (await apiFetch(
    orgSlug,
    setupPath("approval", `/actions/options${buildQuery({ module })}`),
  )) as ApproverOptions & Pick<EditorChoices, "savedActions" | "functions">;
}

export async function saveProcess(
  orgSlug: string,
  kind: ProcessKind,
  id: string | undefined,
  data: UpdateProcessInput,
): Promise<ApprovalProcess> {
  return (await apiFetch(orgSlug, setupPath(kind, id ? `/${encodeURIComponent(id)}` : ""), {
    method: id ? "PATCH" : "POST",
    body: data,
  })) as ApprovalProcess;
}

export async function deleteProcess(orgSlug: string, kind: ProcessKind, id: string): Promise<void> {
  await apiFetch(orgSlug, setupPath(kind, `/${encodeURIComponent(id)}`), { method: "DELETE" });
}

export async function reorderProcesses(
  orgSlug: string,
  kind: ProcessKind,
  ids: string[],
): Promise<ApprovalProcess[]> {
  return processList(
    kind,
    await apiFetch(orgSlug, setupPath(kind, "/actions/reorder"), {
      method: "POST",
      body: { ids },
    }),
  );
}

export async function fetchRecordApproval(
  orgSlug: string,
  module: string,
  recordId: string,
): Promise<RecordApprovalStatus | null> {
  const res = (await apiFetch(
    orgSlug,
    `/crm/v2.1/${encodeURIComponent(module)}/${encodeURIComponent(recordId)}/approval`,
  )) as { approval: RecordApprovalStatus | null } | null;
  return res?.approval ?? null;
}

export async function resubmitRecordApproval(
  orgSlug: string,
  module: string,
  recordId: string,
  requestId: string,
) {
  await apiFetch(
    orgSlug,
    `/crm/v2.1/${encodeURIComponent(module)}/${encodeURIComponent(recordId)}/approval`,
    {
      method: "POST",
      body: { requestId },
    },
  );
}
