"use server";

import type { HomeActivities, HomeComponent, HomeList } from "@crm/core/home-pages/model";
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

/** Puts the classic page in the order this person wants. */
export async function orderClassicHome(
  orgSlug: string,
  ids: readonly string[],
): Promise<ActionState> {
  declareActionExempt("memberOnly", "everybody orders the classic page for themselves");
  const ctx = await requireOrgContext(orgSlug);
  try {
    await getHomePages().orderClassic(ctx, ids);
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}

/** Remembers the columns, page size, widths or view the person gave one list of a page. */
export async function rememberHomeList(
  orgSlug: string,
  pageId: string,
  componentId: string,
  list: HomeList,
): Promise<ActionState> {
  declareActionExempt("memberOnly", "keeps the person's own choice of a list");
  const ctx = await requireOrgContext(orgSlug);
  try {
    await getHomePages().rememberList(ctx, pageId, componentId, list);
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}

/** Remembers how the person left the list of their open activities. */
export async function rememberHomeActivities(
  orgSlug: string,
  activities: HomeActivities,
): Promise<ActionState> {
  declareActionExempt("memberOnly", "keeps the person's own choice of a list");
  const ctx = await requireOrgContext(orgSlug);
  try {
    await getHomePages().rememberActivities(ctx, activities);
    return { status: "success" };
  } catch (error) {
    return actionErrorState(error);
  }
}
