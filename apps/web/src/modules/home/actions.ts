"use server";

import type { HomeComponent } from "@crm/core/home-pages/model";
import { declareActionExempt } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { getHomePages } from "@/lib/home-pages";
import { requireOrgContext } from "@/lib/session";

/** Opens one of the person's home pages, now and at the next visit. */
export async function chooseHomePage(orgSlug: string, id: string): Promise<ActionState> {
  declareActionExempt("memberOnly", "chooses among the home pages this person already has");
  const ctx = await requireOrgContext(orgSlug);
  try {
    await getHomePages().choose(ctx, id);
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}

/** Stores the person's own page; null brings its first components back. */
export async function saveOwnHomePage(
  orgSlug: string,
  revision: number,
  components: readonly HomeComponent[] | null,
): Promise<ActionState> {
  declareActionExempt("memberOnly", "everybody arranges their own home page");
  const ctx = await requireOrgContext(orgSlug);
  try {
    await getHomePages().saveOwn(ctx, revision, components);
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}
