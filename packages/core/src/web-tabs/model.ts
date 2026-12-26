import { z } from "zod";

/** Shared with the browser. */
export const WEB_TAB_LIMITS = { tabs: 25, name: 50, url: 2000, parameters: 20 } as const;

/** Places of the menu a tab can stand in; `root` is below the folders. */
export const WEB_TAB_FOLDERS = ["root", "sales", "activities", "integrations"] as const;
export type WebTabFolder = (typeof WEB_TAB_FOLDERS)[number];

/** What an address can carry about whoever opens it. All of it is the person's own to see. */
export const WEB_TAB_VALUES = [
  "user.id",
  "user.name",
  "user.email",
  "user.role",
  "user.profile",
  "user.timeZone",
  "organization.id",
  "organization.name",
  "organization.timeZone",
] as const;
export type WebTabValue = (typeof WEB_TAB_VALUES)[number];
export type WebTabValues = Readonly<Record<WebTabValue, string>>;

/** An http or https address without a user name or password in it; null for anything else. */
export function webAddress(text: string): URL | null {
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) return null;
  const url = new URL(text);
  return url.username || url.password || !url.hostname ? null : url;
}

export const webTabParameterSchema = z.object({
  name: z
    .string()
    .trim()
    .regex(/^[^\s=&#?]{1,100}$/),
  value: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("merge"), value: z.enum(WEB_TAB_VALUES) }),
    z.object({ kind: z.literal("text"), text: z.string().max(500) }),
  ]),
});
export type WebTabParameter = z.infer<typeof webTabParameterSchema>;

export const fixedComponentArguments = z
  .record(
    z.string().regex(/^[a-z][A-Za-z0-9_]{0,29}$/),
    z.strictObject({ kind: z.literal("text"), text: z.string().max(500) }),
  )
  .refine((all) => Object.keys(all).length <= 20);

export const webTabInputSchema = z
  .object({
    name: z.string().trim().min(1).max(WEB_TAB_LIMITS.name),
    /** Empty when the tab shows a widget. */
    url: z.string().trim().max(WEB_TAB_LIMITS.url),
    widgetId: z.uuid().nullable().default(null),
    componentId: z.uuid().nullable().optional(),
    componentArguments: fixedComponentArguments.optional(),
    parameters: z.array(webTabParameterSchema).max(WEB_TAB_LIMITS.parameters),
    /** Administrators see every tab and need not be listed. */
    profileIds: z.array(z.uuid()).max(500),
    folder: z.enum(WEB_TAB_FOLDERS),
  })
  .refine(({ widgetId, componentId }) => !widgetId || !componentId, { path: ["componentId"] })
  .refine(({ url, widgetId, componentId }) => Boolean(widgetId || componentId || webAddress(url)), {
    path: ["url"],
  })
  .transform((input) => ({
    ...input,
    ...(input.widgetId || input.componentId ? { url: "", parameters: [] } : {}),
    ...(input.componentId ? {} : { componentArguments: undefined }),
  }));
export type WebTabInput = z.infer<typeof webTabInputSchema>;

export interface WebTab extends WebTabInput {
  id: string;
  revision: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

/** What the menu needs; the address stays on the server until the tab is opened. */
export type WebTabLink = Pick<WebTab, "id" | "name" | "folder">;

/** The address with its parameters filled in. What the address already holds stays as typed. */
export function filledAddress(
  { url, parameters }: Pick<WebTabInput, "url" | "parameters">,
  values: Partial<WebTabValues>,
): string {
  if (!parameters.length) return url;
  const added = parameters
    .map(({ name, value }) => {
      const text = value.kind === "text" ? value.text : (values[value.value] ?? "");
      return `${encodeURIComponent(name)}=${encodeURIComponent(text)}`;
    })
    .join("&");
  const [page = "", ...hash] = url.split("#");
  const joint = !page.includes("?") ? "?" : /[?&]$/.test(page) ? "" : "&";
  return `${page}${joint}${added}${hash.length ? `#${hash.join("#")}` : ""}`;
}

/**
 * How far a shown site is locked in. It keeps its own origin, so its sign-in works, and the
 * browser keeps different origins apart. A site on our own host name shares our cookies even
 * on another port; it loses its origin as well. Our own pages are never shown (null).
 */
export function frameSandbox(address: string, own: { origin: string }): string | null {
  const [site, app] = [new URL(address), new URL(own.origin)];
  if (site.origin === app.origin) return null;
  const rights = "allow-scripts allow-forms allow-popups allow-downloads";
  return site.hostname === app.hostname
    ? rights
    : `${rights} allow-same-origin allow-popups-to-escape-sandbox`;
}
