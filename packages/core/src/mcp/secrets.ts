import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { derivePurposeKey } from "../webforms/tokens";

export type TokenKind = "code" | "access" | "refresh";
const PREFIX: Record<TokenKind, string> = {
  code: "crmcode",
  access: "crmaccess",
  refresh: "crmrefresh",
};

export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** The organization is part of the value, so that it is looked up inside row level security. */
export const newToken = (kind: TokenKind, orgId: string) =>
  `${PREFIX[kind]}_${orgId.replaceAll("-", "")}_${randomBytes(32).toString("base64url")}`;

/** The organization a token says it belongs to; null when it cannot be one of ours. */
export function organizationOf(kind: TokenKind, token: string): string | null {
  const [, prefix, org] = /^([a-z]+)_([0-9a-f]{32})_[\w-]{43}$/.exec(token) ?? [];
  if (prefix !== PREFIX[kind] || !org) return null;
  return org.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

/** PKCE with S256, the one method we offer. */
export function answersChallenge(verifier: string, challenge: string): boolean {
  if (!/^[\w.~-]{43,128}$/.test(verifier)) return false;
  return sameText(createHash("sha256").update(verifier).digest("base64url"), challenge);
}

export function sameText(a: string, b: string): boolean {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Proof that a client id is one we gave out. */
export const signClient = (payload: string) =>
  createHmac("sha256", derivePurposeKey("mcp-client")).update(payload).digest("base64url");
