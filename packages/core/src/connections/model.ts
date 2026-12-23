import { z } from "zod";

/** Ways of signing in that work with what an administrator types alone. */
export const CONNECTION_KINDS = ["none", "api_key", "basic", "bearer"] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

export const CONNECTION_LIMITS = {
  /** Connections one organization keeps. */
  connections: 100,
  hosts: 10,
  milliseconds: 10_000,
  answerBytes: 512 * 1024,
  redirects: 3,
  /** Requests of one run of a function. */
  requestsPerRun: 20,
} as const;

export const REQUEST_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type RequestMethod = (typeof REQUEST_METHODS)[number];

/** Headers that say who asks and where to; the connection and the application set them alone. */
const RESERVED_HEADERS = new Set([
  "accept-encoding",
  "authorization",
  "connection",
  "content-length",
  "cookie",
  "expect",
  "host",
  "keep-alive",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "via",
]);
export const isHeaderName = (name: string) => /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/.test(name);
export const isReservedHeader = (name: string) =>
  RESERVED_HEADERS.has(name.toLowerCase()) || /^(proxy-|x-forwarded-)/i.test(name);

/** A full DNS name; numbers that stand for an address and names of a local network are none. */
export const isHostName = (host: string): boolean =>
  host.length <= 253 &&
  /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$/.test(host) &&
  !/\.(local|localhost|internal|intranet|lan|home|corp|arpa|onion)$/.test(host);

const host = z.string().trim().toLowerCase().refine(isHostName, "invalid");

export const connectionInputSchema = z
  .object({
    name: z.string().trim().min(1, "required").max(100),
    apiName: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,49}$/),
    description: z.string().trim().max(1000).default(""),
    kind: z.enum(CONNECTION_KINDS),
    hosts: z
      .array(host)
      .min(1, "required")
      .max(CONNECTION_LIMITS.hosts, "too_long")
      .transform((hosts) => [...new Set(hosts)]),
    placement: z.enum(["header", "query"]).nullable().default(null),
    keyName: z.string().trim().max(100).default(""),
    userName: z.string().max(255).default(""),
    /** The key, password or token. Empty keeps the stored one. */
    secret: z.string().max(5_000).default(""),
    active: z.boolean().default(true),
  })
  .superRefine((input, ctx) => {
    const refuse = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (/[\r\n\0]/.test(input.secret)) refuse("secret", "invalid");
    if (input.kind === "api_key") {
      if (!input.keyName) refuse("keyName", "required");
      else if (
        input.placement === "query"
          ? !/^[\w.~[\]-]+$/.test(input.keyName)
          : !isHeaderName(input.keyName) || isReservedHeader(input.keyName)
      )
        refuse("keyName", "invalid");
      if (!input.placement) refuse("placement", "required");
    }
    // A colon would end the user name and begin the password.
    if (input.kind === "basic" && (!input.userName || /[:\r\n\0]/.test(input.userName)))
      refuse("userName", input.userName ? "invalid" : "required");
  });
export type ConnectionInput = z.input<typeof connectionInputSchema>;

/** A connection as pages see it: whether it has a secret, never the secret. */
export interface Connection {
  id: string;
  name: string;
  apiName: string;
  description: string;
  kind: ConnectionKind;
  hosts: string[];
  placement: "header" | "query" | null;
  keyName: string;
  userName: string;
  active: boolean;
  lastUsedAt: string | null;
  lastStatus: number | null;
  revision: number;
  updatedAt: string;
  updatedBy: string;
}

const plain = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export const outsideRequestSchema = z.strictObject({
  connection: z.string().min(1).max(100),
  url: z.string().min(1).max(8_000),
  type: z.string().toUpperCase().pipe(z.enum(REQUEST_METHODS)).default("GET"),
  /** Into the address of a GET or DELETE, otherwise the body as a form sends it. */
  parameters: z.record(z.string().max(200), plain).default({}),
  headers: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
  /** A text goes as it is, everything else as JSON. */
  body: z.unknown().optional(),
});
export type OutsideRequest = z.input<typeof outsideRequestSchema>;
export interface OutsideAnswer {
  status: number;
  headers: Record<string, string>;
  /** JSON as data, everything else as text. */
  body: unknown;
}
