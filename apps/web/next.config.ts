import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import createNextIntlPlugin from "next-intl/plugin";
import { writeSourceTexts } from "./source-texts";

const monorepoRoot = fileURLToPath(new URL("../..", import.meta.url));

/** The migrations this build needs; the running application compares them with the database. */
const migrations = readdirSync(new URL("../../packages/db/migrations", import.meta.url))
  .filter((name) => name.endsWith(".sql"))
  .sort();

const config: NextConfig = {
  env: { CRM_REQUIRED_MIGRATIONS: migrations.join(",") },
  // Internal packages are consumed as TypeScript source.
  transpilePackages: ["@crm/core", "@crm/db"],
  serverExternalPackages: ["pg"],
  outputFileTracingRoot: monorepoRoot,
  turbopack: { root: monorepoRoot },
  devIndicators: false,
  // The development server would print the arguments of every action: keys, tokens, invitations.
  logging: { serverFunctions: false },
  /**
   * No upgrade reminders: they would rewrite the tracked AGENTS.md on every `next dev` and look
   * up advisories during builds. Dependency updates go through the repository's own review.
   */
  experimental: {
    agentUpgrade: false,
    // Code that few pages share would end in many small files; with a hundred milliseconds to the
    // server those cost a page more than the few kilobytes it could do without.
    turbopackChunking: { requestCost: 250_000, minChunkSize: 60_000 },
  },
  /**
   * `pnpm dev` serves one origin, http://127.0.0.1:<port>, and sign-in refuses every other one.
   * A page opened by the name localhost moves there instead of failing at the sign-in form.
   */
  async redirects() {
    // The address the deals list has in the reference CRM.
    const moved = [
      {
        source: "/crm/:org/tab/Potentials/:path*",
        destination: "/crm/:org/tab/Deals/:path*",
        permanent: false,
      },
    ];
    const appUrl = process.env.APP_URL;
    if (process.env.NODE_ENV !== "development" || !appUrl) return moved;
    const { hostname, origin } = new URL(appUrl);
    if (hostname !== "127.0.0.1") return moved;
    return [
      ...moved,
      {
        source: "/:path((?!api/|_next/|crm/v).*)",
        has: [{ type: "host", value: "localhost" }],
        destination: `${origin}/:path`,
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      {
        // Everything except the portal (own headers), the embeddable public web forms and the
        // files of widgets: each of those answers with a stricter policy of its own (ADR 0034).
        source: "/((?!portal/|f/|b/|api/public/|crm/v2.2/widget_files/).*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=()",
          },
        ],
      },
      {
        source: "/b/:key",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors *;" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Cache-Control", value: "no-store, max-age=0" },
        ],
      },
      {
        // Stored files are data: even if one were opened as a page, it could run nothing.
        source: "/crm/v2.2/documents/items/:id/content",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "sandbox; default-src 'none'; frame-ancestors 'none'",
          },
        ],
      },
      {
        // The same for the pictures people upload.
        source: "/crm/v2.2/:picture(org/logo|signals/icons/.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "sandbox; default-src 'none'; frame-ancestors 'none'",
          },
        ],
      },
      {
        // The same for script files, which only ever run inside a sandbox (ADR 0034).
        source: "/crm/v2.2/client_code/resources/:id",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "sandbox; default-src 'none'; frame-ancestors 'none'",
          },
        ],
      },
      {
        // The address of the page is the key to it.
        source: "/unsubscribe/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      {
        source: "/portal/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },
};

const complete = createNextIntlPlugin()(config);

export default function nextConfig(phase: string): NextConfig {
  if (phase === PHASE_PRODUCTION_BUILD) writeSourceTexts();
  return complete;
}
