import type {
  ActionKind,
  ApprovalDetail,
  ApprovalHistoryItem,
  ApprovalListItem,
  ApprovalProcess,
  ApproverOptions,
  ApproverState,
  DecisionAction,
  DecisionInput,
  FieldUpdateAction,
  Page,
  ProcessCondition,
  ProcessKind,
  ProcessStep,
  ProcessTrigger,
  RecordApprovalStatus,
  RequestStatus,
  UpdateProcessInput,
  UserRef,
} from "@crm/core/approvals";

export type {
  ActionKind,
  ApprovalDetail,
  ApprovalHistoryItem,
  ApprovalListItem,
  ApprovalProcess,
  ApproverOptions,
  ApproverState,
  DecisionAction,
  DecisionInput,
  FieldUpdateAction,
  Page,
  ProcessCondition,
  ProcessKind,
  ProcessStep,
  ProcessTrigger,
  RecordApprovalStatus,
  RequestStatus,
  UpdateProcessInput,
  UserRef,
};

export type ApprovalCounts = {
  blueprint: number;
  approval: number;
  review: number;
  image_validation: number;
};

export type HistoryMeta = {
  types: string[];
  actions: ActionKind[];
  modules: string[];
  users: UserRef[];
};

export type MyJobsTabKey = "blueprint" | "approval" | "review" | "image_validation";
