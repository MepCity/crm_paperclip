import type { Criteria, FieldDefinition } from "../records/contract";
import type { ViewSharing } from "../records/custom-views";
import { canSummarizeBy } from "../records/summary-groups";

export const MIN_SPLIT_PARTS = 2;
export const MAX_SPLIT_PARTS = 10;
export const MAX_SPLIT_CRITERIA = 10;
/** Of one module, whoever made them. */
export const MAX_SPLIT_VIEWS = 10;
export const MAX_SPLIT_NAME = 100;
/** Page sizes the record list knows. */
export const SPLIT_PER_PART = [10, 20, 30, 40, 50, 100] as const;

/** One small table of a split view. */
export interface SplitPart {
  /** Of a view divided by criteria. */
  name?: string;
  criteria?: Criteria;
  /** Of a view divided by a field: a stored value or user id, null for records without one. */
  value?: string | null;
  columns: readonly string[];
  /** The reader may not see what this part is divided by; it says nothing more about itself. */
  concealed?: true;
}

export interface SplitViewInput {
  module: string;
  name: string;
  sharing: ViewSharing;
  basis: "field" | "criteria";
  /** A pick list or user field; null when the view is divided by criteria. */
  field: string | null;
  perPart: number;
  parts: readonly SplitPart[];
}
export interface SplitView extends SplitViewInput {
  id: string;
  /** Goes up with every change; an update names the one it saw. */
  revision: number;
  createdBy: string;
  editable: boolean;
  deletable: boolean;
}
export interface SplitViewList {
  views: readonly SplitView[];
  /** The view this person opens first. */
  defaultId: string | null;
}

/** Whether a view can be divided by this field. */
export const canSplitBy = (field: FieldDefinition): boolean =>
  field.views.view &&
  (field.dataType === "picklist" || field.dataType === "ownerlookup") &&
  canSummarizeBy(field);
