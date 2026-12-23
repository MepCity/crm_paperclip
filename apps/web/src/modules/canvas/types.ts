import type { CanvasForEditor } from "@crm/core/canvas/model";

/** Who saved the version that is stored now, when a save came too late. */
export interface StaleSave {
  revision: number;
  savedBy: string | null;
  savedAt: string;
}
export type CanvasResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      message: string;
      fields?: Readonly<Record<string, readonly string[]>>;
      stale?: StaleSave;
    };
export type SavedCanvas = Pick<CanvasForEditor, "id" | "name" | "revision">;
/** Names of the people who made or changed designs. */
export type People = Readonly<Record<string, string>>;
