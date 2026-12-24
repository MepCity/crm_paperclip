import type { AuditAction, AuditArea, SettingChange } from "@crm/core/audit-log";

/** Setting behind the first part of a `/crm/v…/settings/<part>` address. */
const AREAS: Readonly<Record<string, AuditArea>> = {
  member_access: "users",
  hierarchy: "hierarchy",
  profiles: "profiles",
  roles: "roles",
  groups: "groups",
  sharing_rules: "data_sharing",
  module_defaults: "data_sharing",
  modules: "modules_fields",
  fields: "modules_fields",
  layouts: "modules_fields",
  conversion_mapping: "modules_fields",
  validation_rules: "validation_rules",
  layout_rules: "layout_rules",
  record_locking_configurations: "record_locking",
  translations: "translations",
  map_dependency: "map_dependency",
  tags: "tags",
  email_templates: "email_templates",
  inventory_templates: "inventory_templates",
  unsubscribe_links: "unsubscribe_links",
  webforms: "webforms",
  webform_auto_response_rules: "auto_response_rules",
  portals: "portals",
  ads: "ads",
  cadences: "cadences",
  approval_processes: "approval_processes",
  review_processes: "review_processes",
  journeys: "journeys",
  scoring_rules: "scoring_rules",
  price_rules: "price_rules",
  product_rules: "product_rules",
  guided_flows: "guided_flows",
  assignment_thresholds: "assignment_thresholds",
  variables: "variables",
  variable_groups: "variables",
};

/** Requests below a setting that change no setting: previews, a user's own marks, running items. */
const NOT_A_CHANGE = new Set([
  "preview",
  "print",
  "render",
  "favorite",
  "enroll",
  "enrollments",
  "instances",
  "options",
]);

const BY_NAME: Readonly<Record<string, AuditAction>> = {
  activate: "activated",
  deactivate: "deactivated",
  publish: "published",
  // An A/B test of a web form.
  start: "activated",
  resume: "activated",
  pause: "deactivated",
  stop: "deactivated",
  reorder: "reordered",
  clone: "cloned",
};
const BY_METHOD: Readonly<Record<string, AuditAction>> = {
  POST: "created",
  PUT: "updated",
  PATCH: "updated",
  DELETE: "deleted",
};

type Request = {
  method: string;
  pathname: string;
  params: Readonly<Record<string, string>>;
  query: Readonly<Record<string, string>>;
};

const NAME_KEYS = [
  "name",
  "label",
  "field_label",
  "display_label",
  "title",
  "email",
  "plural_label",
  "api_name",
];

/** The first text under one of `keys`, nearest to the top of a JSON value. */
function find(value: unknown, keys: readonly string[]): string | null {
  let level: unknown[] = [value];
  for (let depth = 0; depth < 4 && level.length; depth += 1) {
    const next: unknown[] = [];
    for (const item of level) {
      if (!item || typeof item !== "object") continue;
      const object = item as Record<string, unknown>;
      if (!Array.isArray(item))
        for (const key of keys) {
          const found = object[key];
          if (typeof found === "string" && found.trim()) return found;
        }
      // Only the first of a list: a name further down belongs to a part of the setting.
      next.push(...(Array.isArray(item) ? item.slice(0, 1) : Object.values(object)));
    }
    level = next;
  }
  return null;
}

/** Whether the address changes a setting; the recycle bin and the server actions note their own. */
export function settingOf(method: string, pathname: string): AuditArea | null {
  if (!BY_METHOD[method]) return null;
  const parts = pathname.split("/").filter(Boolean).slice(2);
  if (parts[0] === "org" && parts[1] === "taxes") return "taxes";
  if (parts[0] !== "settings" || parts.some((part) => NOT_A_CHANGE.has(part))) return null;
  // `settings/automation/<setting>` groups some of them.
  return AREAS[parts[parts[1] === "automation" ? 2 : 1] ?? ""] ?? null;
}

/** What a successful settings request did, from its address, body and answer. */
export function settingChange(
  { method, pathname, params, query }: Request,
  body: unknown,
  result: unknown,
): SettingChange | null {
  const area = settingOf(method, pathname);
  if (!area) return null;
  const own = Object.entries(params).filter(([key]) => key !== "module" && key !== "action");
  const last = pathname.split("/").filter(Boolean).at(-1) ?? "";
  const addressed = own.at(-1)?.[1] ?? query.id ?? null;
  const action =
    (last === "activate" && method === "DELETE" ? "deactivated" : BY_NAME[last]) ??
    // A request below an existing item (`…/webforms/7/locations`) changes that item.
    (own.length && addressed && decodeURIComponent(last) !== addressed
      ? "updated"
      : area === "taxes"
        ? "updated"
        : (BY_METHOD[method] ?? "updated"));
  const module =
    params.module ?? query.module ?? find(body, ["module"]) ?? find(result, ["module"]);
  return {
    area,
    action,
    module,
    targetId: addressed ?? find(result, ["id"]) ?? find(body, ["id"]),
    targetName:
      area === "taxes" || action === "reordered"
        ? null
        : (find(body, NAME_KEYS) ?? find(result, NAME_KEYS)),
  };
}
