import { isAppError } from "@crm/core/errors";
import { notFound } from "next/navigation";

/** What a forecast page reads; null when the profile may not see it, a 404 when it is not there. */
export async function readForecasts<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (isAppError(error) && error.code === "permission_denied") return null;
    if (isAppError(error) && error.code === "not_found") notFound();
    throw error;
  }
}
