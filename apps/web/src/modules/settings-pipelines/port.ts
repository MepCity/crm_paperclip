import type {
  PipelineInput,
  PipelineSettings,
  StagesInput,
  TransferInput,
  TransferResult,
} from "@crm/core/records/pipeline-service";
import type { ActionState } from "@/lib/action";

export type { PipelineInput, PipelineSettings, StagesInput, TransferInput };
export type PipelineRow = PipelineSettings["pipelines"][number];
export type StageRow = PipelineSettings["stages"][number];

/** Every change names the revision the administrator was looking at. */
export interface PipelineActions {
  saveStages(revision: string, stages: StagesInput): Promise<ActionState>;
  savePipeline(revision: string, pipeline: PipelineInput): Promise<ActionState>;
  reorder(revision: string, ids: string[]): Promise<ActionState>;
  remove(
    revision: string,
    id: string,
    transfer?: TransferInput,
  ): Promise<{ state: ActionState; result?: TransferResult }>;
}
