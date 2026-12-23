import { z } from "zod";
import parseIp from "./ip";

export const TRUSTED_DOMAIN_LIMITS = { domains: 100 } as const;

/**
 * The host name a person means by `example.com`, `Example.com.` or `https://example.com/`, or null.
 * Ports, paths, user names, addresses and names without a dot are no domains to trust.
 */
export function parseDomain(text: string): string | null {
  const typed = text.trim();
  if (!typed || /[\s\\*]/.test(typed)) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    return null;
  }
  if (url.username || url.password || url.port || url.search || url.hash || url.pathname !== "/")
    return null;
  const host = url.hostname.replace(/\.$/, "");
  const labels = host.split(".");
  if (labels.length < 2 || host.length > 253 || parseIp(host)) return null;
  return labels.every((label) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? host : null;
}

export const trustedDomainInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  domain: z
    .string()
    .max(300)
    .refine((text) => parseDomain(text) !== null, "domain"),
  description: z.string().trim().max(500).default(""),
});
export type TrustedDomainInput = z.input<typeof trustedDomainInputSchema>;

export interface TrustedDomain {
  id: string;
  name: string;
  domain: string;
  description: string;
  updatedAt: string;
  updatedByName: string | null;
}
