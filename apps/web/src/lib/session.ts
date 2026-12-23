import {
  NotFoundError,
  requireOrgContext as readOrgContext,
  getSession as readSession,
  UnauthenticatedError,
} from "@crm/core";
import { isEntryRefusal } from "@crm/core/errors";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { REQUESTED_PATH_HEADER } from "./requested-path";

export const getSession = cache(async () => readSession(new Headers(await headers())));

export async function requireUser(next = "/") {
  const session = await getSession();
  if (!session) redirect(`/sign-in?next=${encodeURIComponent(next)}`);
  return session.user;
}

export const requireOrgContext = cache(async (orgSlug: string) => {
  try {
    return await readOrgContext(new Headers(await headers()), orgSlug);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof UnauthenticatedError) {
      redirect(`/sign-in?next=${encodeURIComponent(await requestedPath(`/crm/${orgSlug}`))}`);
    }
    if (isEntryRefusal(error)) {
      if (error.code === "address_not_allowed")
        redirect(`/account/blocked?next=${encodeURIComponent(`/crm/${orgSlug}`)}`);
      redirect(
        `/account/security?next=${encodeURIComponent(await requestedPath(`/crm/${orgSlug}`))}`,
      );
    }
    throw error;
  }
});

/** The address being opened when it lies under `home`, otherwise `home` itself. */
async function requestedPath(home: string): Promise<string> {
  const path = (await headers()).get(REQUESTED_PATH_HEADER) ?? "";
  return path.startsWith(`${home}/`) || path.startsWith(`${home}?`) ? path : home;
}
