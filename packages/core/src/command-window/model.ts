import { z } from "zod";
import { foldCase } from "../text";

/** Shared with the browser (ADR 0053). */
export const COMMAND_LIMITS = { commands: 30, recent: 8, keys: 3 } as const;
/** Opens the command window; nobody can give it to a command. */
export const WINDOW_KEYS = "cc";
/** Keys of one shortcut follow each other within this time. */
export const KEY_PAUSE_MS = 1_000;

/** One pressed key as shortcuts store it, or null when it is not a letter or a digit. */
export function shortcutKey(key: string): string | null {
  // Typed Turkish: I, İ and ı are the same key as i.
  const folded = foldCase(key);
  return /^[\p{L}\p{N}]$/u.test(folded) ? folded : null;
}
/** "C C" for `cc`. */
export const showKeys = (keys: string): string => [...keys.toUpperCase()].join(" ");

/** Two shortcuts of which one could never be typed to its end, or would run with the other. */
export const keysClash = (one: string, other: string): boolean =>
  one.includes(other) || other.includes(one);

export interface CustomCommand {
  id: string;
  name: string;
  description: string;
  /** The keys the person gave it. */
  keys: string | null;
}
export interface CommandWindowState {
  shortcuts: boolean;
  /** Ids of the commands used last, newest first. */
  recent: string[];
  commands: CustomCommand[];
  /** Whether the person may write commands. */
  manages: boolean;
}

/** `go:leads`, `create:Leads`, `settings:users`, `do:note`, `script:<id>`; never a record. */
const usedId = z.string().regex(/^(go|create|settings|do|script):[A-Za-z0-9_:.-]{1,120}$/);
export const commandWindowChangeSchema = z
  .strictObject({ shortcuts: z.boolean(), used: usedId })
  .partial();
export type CommandWindowChange = z.infer<typeof commandWindowChangeSchema>;

export const commandKeysSchema = z.strictObject({
  keys: z
    .string()
    .max(20)
    .transform((typed) => [...typed.replace(/\s+/g, "")].map(shortcutKey))
    .refine(
      (keys) => keys.length > 0 && keys.length <= COMMAND_LIMITS.keys && !keys.includes(null),
      "invalid",
    )
    .transform((keys) => keys.join(""))
    .nullable(),
});
