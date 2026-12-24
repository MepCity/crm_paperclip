"use server";

import { headers } from "next/headers";
import { declareActionExempt } from "@/lib/access/action-guard";
import { actionErrorState } from "@/lib/action-language";
import { pageTranslations } from "@/lib/page-language";
import { requireUser } from "@/lib/session";
import { answerAuthorization, readAuthorization } from "@/server/mcp/authorize";

export type AuthorizationQuery = Record<string, string | string[] | undefined>;

/**
 * The answer of the person on the consent page. The request is read and checked again: what the
 * page showed may no longer hold, and an action can be called without the page.
 */
export async function answerClient(
  query: AuthorizationQuery,
  agreed: boolean,
): Promise<{ url: string } | { url?: undefined; problem: string }> {
  declareActionExempt("memberOnly", "right and access list are checked with the request");
  const user = await requireUser();
  try {
    const read = await readAuthorization(query, user, new Headers(await headers()));
    if ("problem" in read) {
      const t = await pageTranslations();
      return { problem: t(`mcp.consent.problems.${read.problem}`) };
    }
    return { url: await answerAuthorization(read, agreed === true) };
  } catch (error) {
    const state = await actionErrorState(error);
    return { problem: state.status === "error" ? state.message : "" };
  }
}
