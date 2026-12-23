import type {
  CpqModule,
  GuidedFlow,
  GuidedFlowInput,
  GuidedModule,
  GuidedQuestion,
} from "@crm/core/records/cpq";
import { CPQ_LIMITS } from "@crm/core/records/cpq";
import { layoutIdOf } from "./kinds";

export interface QuestionDraft {
  key: number;
  title: string;
  text: string;
  inputs: readonly { key: number; module: GuidedModule | ""; field: string }[];
}
export interface GuidedDraft {
  name: string;
  description: string;
  active: boolean;
  module: CpqModule;
  questions: readonly QuestionDraft[];
}

let keys = 0;
export const newInput = (): QuestionDraft["inputs"][number] => ({
  key: ++keys,
  module: "",
  field: "",
});
export const newQuestion = (): QuestionDraft => ({
  key: ++keys,
  title: "",
  text: "",
  inputs: [newInput()],
});

export const draftOfGuided = (rule: GuidedFlow): GuidedDraft => ({
  name: rule.name,
  description: rule.description,
  active: rule.active,
  module: rule.module,
  questions: rule.questions.map(({ title, text, inputs }) => ({
    key: ++keys,
    title,
    text,
    inputs: inputs.map((input) => ({ ...input, key: ++keys })),
  })),
});

export const questionsOf = (draft: GuidedDraft): GuidedQuestion[] =>
  draft.questions.map(({ title, text, inputs }) => ({
    title,
    text,
    // The server refuses what is still empty.
    inputs: inputs.map(({ module, field }) => ({ module: module as GuidedModule, field })),
  }));
export const inputOfGuided = (draft: GuidedDraft): GuidedFlowInput => ({
  name: draft.name,
  description: draft.description,
  active: draft.active,
  module: draft.module,
  layoutId: layoutIdOf(draft.module),
  questions: questionsOf(draft),
});

export const inputsOf = (draft: GuidedDraft): number =>
  draft.questions.reduce((sum, { inputs }) => sum + inputs.length, 0);
export const isGuidedComplete = (draft: GuidedDraft): boolean =>
  Boolean(draft.name.trim()) &&
  draft.questions.length > 0 &&
  inputsOf(draft) <= CPQ_LIMITS.inputs &&
  draft.questions.every(
    ({ title, text, inputs }) =>
      Boolean(title.trim() && text.trim()) &&
      inputs.length > 0 &&
      inputs.every(({ module, field }) => Boolean(module && field)),
  );
