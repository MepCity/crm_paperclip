import { z } from "zod";

/** Shared with the browser (ADR 0043). */
export const SANDBOX_KINDS = ["configuration", "sample", "partial"] as const;
export type SandboxKind = (typeof SANDBOX_KINDS)[number];
export const RECORD_LIMITS = [100, 500, 1000, 2000, 5000, 10_000] as const;
export const SANDBOX_LIMITS = {
  sandboxes: 2,
  name: 50,
  description: 500,
  samplePerModule: 10,
  users: 200,
} as const;

export interface Sandbox {
  id: string;
  name: string;
  description: string;
  slug: string;
  kind: SandboxKind;
  /** Settings pages it was made with; null for all of them. */
  pages: string[] | null;
  modules: string[];
  recordLimit: number;
  active: boolean;
  revision: number;
  userIds: string[];
  /** Of these, who may not enter because production changed their rights since. */
  pausedIds: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  builtAt: string;
}

export const SANDBOX_ADDRESS = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const settings = {
  name: z.string().trim().min(1).max(SANDBOX_LIMITS.name),
  description: z.string().trim().max(SANDBOX_LIMITS.description),
  userIds: z.array(z.uuid()).min(1).max(SANDBOX_LIMITS.users),
};
export const sandboxChangeSchema = z.strictObject(settings);
export type SandboxChange = z.infer<typeof sandboxChangeSchema>;

export const sandboxInputSchema = z.strictObject({
  ...settings,
  /** The part of the address behind that of the production organization. */
  address: z.string().trim().regex(SANDBOX_ADDRESS),
  kind: z.enum(SANDBOX_KINDS),
  pages: z.array(z.string().min(1).max(60)).max(200).nullable(),
  modules: z.array(z.string().min(1).max(100)).max(300),
  recordLimit: z.union(RECORD_LIMITS.map((limit) => z.literal(limit))),
});
export type SandboxInput = z.infer<typeof sandboxInputSchema>;
