import { isEntryRefusal } from "@crm/core/errors";
import { MCP_SCOPES, redirectTarget } from "@crm/core/mcp";
import { availableServer, isOwnMcpServer } from "@crm/core/mcp/catalogue";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthTitle } from "@/components/auth/auth-scene";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Alert } from "@/components/ui/alert";
import { pageTranslations, titleMetadata } from "@/lib/page-language";
import { requireUser } from "@/lib/session";
import type { AuthorizationQuery } from "@/modules/mcp/consent-actions";
import { ConsentForm } from "@/modules/mcp/consent-form";
import { readAuthorization } from "@/server/mcp/authorize";

export const generateMetadata = titleMetadata("mcp.consent.title");

const texts = (query: AuthorizationQuery): [string, string][] =>
  Object.entries(query).flatMap(([name, value]) =>
    typeof value === "string" ? [[name, value]] : [],
  );

/** An AI client asks to connect: who asks, for which organization and server, and what it may do. */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<AuthorizationQuery>;
}) {
  const query = await searchParams;
  const here = `/oauth/authorize?${new URLSearchParams(texts(query))}`;
  const user = await requireUser(here);
  const t = await pageTranslations();
  const read = await readAuthorization(query, user, new Headers(await headers())).catch(
    (error: unknown) => {
      if (!isEntryRefusal(error)) throw error;
      const page = error.code === "address_not_allowed" ? "blocked" : "security";
      redirect(`/account/${page}?next=${encodeURIComponent(here)}`);
    },
  );
  const account = t("mcp.consent.account", { name: user.name, email: user.email });
  if ("problem" in read)
    return (
      <>
        <AuthTitle>{t("mcp.consent.problemTitle")}</AuthTitle>
        <div className="flex flex-col gap-4">
          <Alert variant="danger">{t(`mcp.consent.problems.${read.problem}`)}</Alert>
          <p className="auth-text">{account}</p>
          {read.back && (
            <p className="auth-text">
              {/* Plain: it leads out of the application, and only when the person says so. */}
              <a href={read.back.url} className="auth-link" rel="noreferrer">
                {t("mcp.consent.back")} ({read.back.host})
              </a>
            </p>
          )}
          <SignOutButton />
        </div>
      </>
    );
  const { client, ctx, server, scopes, redirectUri } = read;
  const target = redirectTarget(redirectUri);
  return (
    <>
      <AuthTitle intro={t("mcp.consent.ask", { client: client.name, organization: ctx.orgName })}>
        {t("mcp.consent.title")}
      </AuthTitle>
      <div className="flex flex-col gap-4">
        {client.host ? (
          <p className="auth-text">{t("mcp.consent.verified", { host: client.host })}</p>
        ) : (
          <Alert variant="warning">{t("mcp.consent.unverified")}</Alert>
        )}
        <dl className="auth-text flex flex-col gap-3">
          <div>
            <dt className="font-semibold">{t("mcp.consent.server")}</dt>
            <dd>
              {server.global
                ? t("mcp.servers.global.name")
                : isOwnMcpServer(server.id)
                  ? server.name
                  : t(`mcp.servers.${availableServer(server.id)?.key ?? "insights"}.name`)}
              {!isOwnMcpServer(server.id) && ` (${server.name})`}
            </dd>
          </div>
          <div>
            <dt className="font-semibold">{t("mcp.consent.may")}</dt>
            <dd>
              <ul className="list-disc ps-5">
                {scopes.map((scope) => (
                  <li key={scope}>
                    {t(scope === MCP_SCOPES.execute ? "mcp.consent.execute" : "mcp.consent.read")}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        </dl>
        <p className="auth-text">{t("mcp.consent.limits")}</p>
        <p className="auth-text">{account}</p>
        <p className="auth-text">
          {target.local ? t("mcp.consent.goesLocal") : t("mcp.consent.goes", { host: target.host })}
        </p>
        <ConsentForm query={Object.fromEntries(texts(query))} />
        <SignOutButton />
      </div>
    </>
  );
}
