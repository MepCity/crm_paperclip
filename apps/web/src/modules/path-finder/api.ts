import type { FinderConfiguration, FinderDetail } from "@crm/core/path-finder/model";
import { NoMessageError } from "@/lib/api/client/message-or";

export const finderUrl = (orgSlug: string, id?: string) =>
  `/crm/${orgSlug}/settings/commandcenter/path-finder${id ? `/${id}` : ""}`;

export async function changeFinder(
  orgSlug: string,
  method: "POST" | "PUT" | "DELETE",
  id?: string,
  input?:
    | Pick<FinderConfiguration, "name" | "description">
    | (FinderConfiguration & { mode: string; updatedAt: string }),
): Promise<FinderDetail | undefined> {
  const response = await fetch(`/crm/v2.1/settings/path-finder${id ? `/${id}` : ""}`, {
    method,
    headers: { "Content-Type": "application/json", "X-CRM-ORG": orgSlug },
    ...(input ? { body: JSON.stringify(input) } : {}),
  });
  if (!response.ok) throw new NoMessageError(response.status);
  if (response.status === 204) return undefined;
  const { finder } = (await response.json()) as { finder: FinderDetail };
  return finder;
}
