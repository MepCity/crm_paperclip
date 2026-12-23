import type { EditorDefinition } from "@crm/core/canvas/model";

/** Where the renderer reads parts from; the editor's one changes, a page's does not. */
export interface CanvasStore {
  get(): EditorDefinition;
  subscribe(listener: () => void): () => void;
  /** The tab a tab group has to show, while somebody edits. */
  openTab?(group: string): string | null;
}

export const fixedStore = (definition: EditorDefinition): CanvasStore => ({
  get: () => definition,
  subscribe: () => () => {},
});
