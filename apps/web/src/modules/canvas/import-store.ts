import type { CanvasPlace } from "@crm/core/canvas/model";

export interface HeldImport {
  place: CanvasPlace;
  name: string;
  /** As it came from the file; the server checks it before the editor opens. */
  definition: unknown;
}
let held: HeldImport | null = null;

/** Carries a chosen file from the list to the editor; a reload forgets it. */
export const holdImport = (design: HeldImport): void => {
  held = design;
};
export const heldImport = (): HeldImport | null => held;
export const dropImport = (): void => {
  held = null;
};
