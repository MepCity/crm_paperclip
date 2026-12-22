import { NotFoundError } from "@crm/core/errors";
import { notFound } from "next/navigation";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Answers a detail page of a stored definition with a real 404 when the id names nothing. Call it
 * in the page itself, after the permission gate and before anything streams: afterwards the
 * status is already 200. The screen loads its own data; any other failure is left to it.
 */
export async function requireFound(id: string, load: (id: string) => Promise<unknown>) {
  if (!UUID.test(id)) notFound();
  try {
    await load(id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
  }
}
